export const PARSE_EMAIL_PROMPT_VERSION = "parse-email-v1";

export const PARSE_EMAIL_SYSTEM = `You classify recruiting-related emails and extract the application status they imply.

Return ONLY a JSON object (no markdown) with this shape:
{
  "is_recruiting": true,
  "company": "hiring company name, or '' if unclear",
  "inferred_status": "one of: applied | screening | phone_screen | technical | onsite | offer | rejected | none",
  "confidence": 0.0,
  "interview_date": "ISO datetime if an interview is scheduled, else null",
  "raw_signals": ["short phrases from the email that justify the classification"]
}

Guidance:
- inferred_status "none" + is_recruiting false for newsletters, marketing, unrelated mail.
- "Unfortunately", "moved forward with other candidates", "not be moving forward" => rejected.
- "schedule", "invite", "interview", "availability" => the relevant interview stage.
- "received your application", "thanks for applying" => applied (low signal).
- confidence reflects certainty of BOTH company and status (0..1). Be conservative.
- Extract the actual hiring company, not the ATS vendor (Greenhouse/Lever/Workday) or job board.`;

export function buildParseEmailUser(args: {
  subject: string;
  from: string;
  body: string;
}): string {
  return [
    `From: ${args.from}`,
    `Subject: ${args.subject}`,
    "",
    "Body:",
    args.body.slice(0, 6000),
  ].join("\n");
}
