import os
import pathlib
import smtplib
import ssl
import sys
from email.message import EmailMessage


def load_env_file(path=".env"):
    if not pathlib.Path(path).is_file():
        return
    for line in pathlib.Path(path).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def send_otp_email(to_email, otp_code, user_name="Citizen"):
    email = os.environ.get("GMAIL_USER", "").strip()
    password = os.environ.get("GMAIL_APP_PASSWORD", "").strip()
    host = os.environ.get("SMTP_HOST", "smtp.gmail.com").strip() or "smtp.gmail.com"
    port = int(os.environ.get("SMTP_PORT", "465"))
    from_name = os.environ.get("SMTP_FROM_NAME", "SchemeSaathi").strip() or "SchemeSaathi"

    if not email or not password:
        raise RuntimeError("SMTP is not configured: set GMAIL_USER and GMAIL_APP_PASSWORD in .env")

    msg = EmailMessage()
    msg["Subject"] = f"Your SchemeSaathi Verification Code: {otp_code}"
    msg["From"] = f"{from_name} <{email}>"
    msg["To"] = to_email

    plain_text = f"""Hello {user_name},

Your SchemeSaathi verification code is: {otp_code}

This code will expire in 5 minutes.
If you did not request this code, please ignore this email.

— Team SchemeSaathi"""

    html = f"""<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;border:1px solid #eaeaea;border-radius:12px;background:#ffffff;">
<div style="text-align:center;margin-bottom:24px;">
<h1 style="color:#102338;margin:0;font-size:26px;letter-spacing:1px;">SchemeSaathi</h1>
<p style="color:#716d82;font-size:13px;margin:4px 0 0;">Government Scheme Discovery &amp; Citizen Verification</p>
</div>
<p style="color:#18162b;font-size:15px;line-height:1.6;">Hello <b>{user_name}</b>,</p>
<p style="color:#504c61;font-size:14px;line-height:1.6;">Thank you for registering with SchemeSaathi. Use the code below to verify your email address and activate your account:</p>
<div style="text-align:center;margin:30px 0;">
<span style="display:inline-block;letter-spacing:8px;font-size:32px;font-weight:800;color:#102338;background:#F8FAFD;padding:14px 28px;border-radius:10px;border:1px dashed #1A3A64;">{otp_code}</span>
</div>
<p style="color:#716d82;font-size:13px;line-height:1.5;">This code will expire in <b>5 minutes</b>. If you did not request this verification, you can safely ignore this message.</p>
<hr style="border:none;border-top:1px solid #f0edf7;margin:28px 0 16px;" />
<p style="color:#9c97aa;font-size:12px;text-align:center;margin:0;">&copy; SchemeSaathi &bull; Government Scheme Discovery &amp; Citizen Verification</p>
</div>"""

    msg.set_content(plain_text)
    msg.add_alternative(html, subtype="html")

    context = ssl.create_default_context()
    with smtplib.SMTP_SSL(host, port, context=context, timeout=15) as server:
        server.login(email, password)
        server.send_message(msg)
    print("SUCCESS")


if __name__ == "__main__":
    load_env_file()
    if len(sys.argv) >= 3:
        to_email = sys.argv[1]
        otp_code = sys.argv[2]
        user_name = sys.argv[3] if len(sys.argv) > 3 else "Citizen"
        send_otp_email(to_email, otp_code, user_name)
    else:
        print("Usage: python3 smtp.py <to_email> <otp_code> [user_name]")
