import 'dotenv/config';
import { getAllLocalSchemes } from '../server/localDataset.ts';
import { createDiskAndSupabaseStore, createSchemeTranslator } from '../server/services/schemeTranslator.ts';

// Run with GEMINI_API_KEY configured. Existing full records with matching
// source hashes are reused, so interrupted runs can be resumed.
const args = process.argv.slice(2);
const numberArg = (name: string, fallback: number) => {
  const raw = args.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${name}`);
  return value;
};
if (!process.env.GEMINI_API_KEY?.trim()) {
  console.error('Set GEMINI_API_KEY to generate scheme translations.');
  process.exitCode = 1;
} else {
  const offset = numberArg('offset', 0);
  const limit = numberArg('limit', Number.MAX_SAFE_INTEGER);
  const requested = args.find(arg => arg.startsWith('--language='))?.split('=')[1] || 'both';
  if (!['hi', 'mr', 'both'].includes(requested)) throw new Error('Use hi, mr, or both');
  const languages = requested === 'both' ? ['hi', 'mr'] as const : [requested as 'hi' | 'mr'];
  const disk = createDiskAndSupabaseStore();
  const translator = createSchemeTranslator(undefined, {
    loadAllIntoMemory: disk.loadAllIntoMemory,
    persistRecord: disk.persistRecord,
  });
  const schemes = getAllLocalSchemes().slice(offset, offset + limit);
  for (let index = 0; index < schemes.length; index += 3) {
    const batch = schemes.slice(index, index + 3);
    await Promise.all(batch.map(async (scheme, batchIndex) => {
      for (const language of languages) {
        const result = await translator.translateSchemes([scheme], language, {
          tier: 'full', maxGenerate: 1,
        });
        if (result.status !== 'ok') {
          console.error(`Stopped at offset ${offset + index + batchIndex}, language ${language}: ${result.status}`);
          process.exitCode = 1;
          return;
        }
      }
    }));
    if (process.exitCode) break;
    console.log(`Processed through ${offset + index + batch.length}`);
  }
}
