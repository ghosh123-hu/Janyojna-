import { Router } from 'express';
import {
  addActivity,
  addSavedScheme,
  ensureProfileForUser,
  findSavedScheme,
  getActivities,
  getDocumentProgress,
  getEligibilityHistory,
  getSavedSchemeIds,
  getUserById,
  insertEligibilityHistory,
  removeSavedScheme,
  updateProfile,
  upsertDocumentProgress,
} from '../authStore.ts';
import { getLocalSchemeById } from '../localDataset.ts';
import { requireAuth } from '../middleware/auth.ts';
import { mapProfileRowToClient, sanitizeProfileUpdate } from '../mappers.ts';
import { formatRelativeTimestamp } from '../util.ts';

const router = Router();

// All routes require a valid local Bearer session token.
router.use(requireAuth);

// Load authenticated citizen's profile + saved schemes + doc readiness + history + activity logs.
router.get('/', async (req, res) => {
  try {
    const userId = req.authUser!.id;
    const user = getUserById(userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }
    const profileRow = ensureProfileForUser(user);

    const eligibilityHistory = getEligibilityHistory(userId).map((h) => ({
      id: h.id,
      schemeId: h.scheme_id,
      schemeName: h.scheme_name,
      status: h.status,
      matchedCount: Number(h.matched_count),
      totalRules: Number(h.total_rules),
      checkedAt: formatRelativeTimestamp(h.checked_at),
    }));

    const activities = getActivities(userId).map((a) => ({
      id: a.id,
      type: a.type,
      description: a.description,
      highlight: a.highlight,
      timestamp: formatRelativeTimestamp(a.created_at),
    }));

    res.json({
      user: req.authUser,
      profile: mapProfileRowToClient(profileRow),
      savedSchemeIds: getSavedSchemeIds(userId),
      docReadyMap: getDocumentProgress(userId),
      eligibilityHistory,
      activities,
    });
  } catch (err: unknown) {
    console.error(`[profile] Workspace load failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to load citizen workspace.' });
  }
});

// Update authenticated citizen's own profile (cannot modify role/id/email).
router.put('/', async (req, res) => {
  try {
    const userId = req.authUser!.id;
    const sanitized = sanitizeProfileUpdate((req.body || {}) as Record<string, unknown>);
    if (sanitized.error || !sanitized.payload) {
      res.status(400).json({ error: sanitized.error || 'Invalid profile data.' });
      return;
    }

    const updated = updateProfile(userId, sanitized.payload);
    addActivity({
      userId,
      type: 'profile',
      description: 'Updated citizen profile for',
      highlight: `${String(updated.name || req.authUser!.name)} (${String(updated.state || 'India')})`,
    });

    res.json({
      profile: mapProfileRowToClient(updated),
    });
  } catch (err: unknown) {
    console.error(`[profile] Profile update failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to save profile right now.' });
  }
});

// Toggle saved scheme for authenticated user.
router.post('/saved-schemes/:schemeId', async (req, res) => {
  try {
    const userId = req.authUser!.id;
    const schemeId = String(req.params.schemeId || '').trim();
    if (!schemeId) {
      res.status(400).json({ error: 'Scheme ID required.' });
      return;
    }

    const localScheme = getLocalSchemeById(schemeId);
    const schemeLabel = localScheme?.shortName || localScheme?.name || schemeId;

    if (findSavedScheme(userId, schemeId)) {
      removeSavedScheme(userId, schemeId);
      addActivity({
        userId,
        type: 'save',
        description: 'Removed saved scheme:',
        highlight: schemeLabel,
      });
      res.json({ saved: false, schemeId });
      return;
    }

    addSavedScheme(userId, schemeId);
    addActivity({
      userId,
      type: 'save',
      description: 'Saved',
      highlight: schemeLabel,
    });
    res.json({ saved: true, schemeId });
  } catch (err: unknown) {
    console.error(`[profile] Saved scheme update failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to update saved schemes.' });
  }
});

// Upsert document readiness state.
router.put('/documents/:docId', async (req, res) => {
  try {
    const userId = req.authUser!.id;
    const docId = String(req.params.docId || '').trim().slice(0, 80);
    const ready = Boolean(req.body?.ready);
    const docName = String(req.body?.docName || docId).trim().slice(0, 120);

    if (!docId) {
      res.status(400).json({ error: 'Document ID required.' });
      return;
    }

    upsertDocumentProgress(userId, docId, ready, docName);
    addActivity({
      userId,
      type: 'document',
      description: ready ? 'Marked ready in checklist:' : 'Marked pending in checklist:',
      highlight: docName,
    });
    res.json({ docId, ready });
  } catch (err: unknown) {
    console.error(`[profile] Document update failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to update document checklist.' });
  }
});

// Record an eligibility check event.
router.post('/eligibility-history', async (req, res) => {
  try {
    const userId = req.authUser!.id;
    const schemeId = String(req.body?.schemeId || '').trim();
    const schemeName = String(req.body?.schemeName || '').trim().slice(0, 200);
    const status = String(req.body?.status || '').trim();
    const matchedCount = Math.max(0, Math.round(Number(req.body?.matchedCount) || 0));
    const totalRules = Math.max(0, Math.round(Number(req.body?.totalRules) || 0));

    if (!schemeId || !schemeName || !['eligible', 'potential', 'not-eligible', 'info', 'not-met'].includes(status)) {
      res.status(400).json({ error: 'Invalid eligibility check record.' });
      return;
    }

    const row = insertEligibilityHistory({
      userId,
      schemeId,
      schemeName,
      status,
      matchedCount,
      totalRules,
    });
    addActivity({
      userId,
      type: 'eligibility',
      description: 'Checked eligibility for',
      highlight: schemeName,
    });

    res.status(201).json({
      item: {
        id: row.id,
        schemeId: row.scheme_id,
        schemeName: row.scheme_name,
        status: row.status,
        matchedCount: row.matched_count,
        totalRules: row.total_rules,
        checkedAt: 'Just now',
      },
    });
  } catch (err: unknown) {
    console.error(`[profile] Eligibility history failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to record eligibility history.' });
  }
});

export default router;
