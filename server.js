import 'dotenv/config';
import express from 'express';
import OpenAI from 'openai';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.OPENAI_MODEL || 'gpt-6-luna';

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '250kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many AI requests. Please wait one minute and try again.' }
});

function getClient() {
  const key = process.env.OPENAI_API_KEY;
  if (!key || key === 'put_your_secret_key_here') {
    const err = new Error('API key is not set. Open the .env file and add your API key.');
    err.status = 503;
    throw err;
  }
  return new OpenAI({ apiKey: key });
}

function requiredText(value, label, max = 4000) {
  if (typeof value !== 'string' || !value.trim()) {
    const err = new Error(`${label} is required.`); err.status = 400; throw err;
  }
  if (value.length > max) {
    const err = new Error(`${label} is too long (maximum ${max} characters).`); err.status = 400; throw err;
  }
  return value.trim();
}

function extractHtml(text) {
  let html = String(text || '').trim();

  // Remove Markdown code fences, if present.
  html = html
    .replace(/^```(?:html)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  // Find the beginning of the actual HTML document.
  const lower = html.toLowerCase();
  const doctypeIndex = lower.indexOf('<!doctype html');
  const htmlIndex = lower.indexOf('<html');

  let start = -1;

  if (doctypeIndex >= 0 && (htmlIndex < 0 || doctypeIndex < htmlIndex)) {
    start = doctypeIndex;
  } else {
    start = htmlIndex;
  }

  if (start < 0) {
    throw new Error(
      'AI returned no HTML document. Try again with a simpler prompt.'
    );
  }

  html = html.slice(start);

  // Reject incomplete HTML instead of displaying a broken page.
  const end = html.toLowerCase().lastIndexOf('</html>');

  if (end < 0) {
    throw new Error(
      'AI output was incomplete. Try generating a smaller website.'
    );
  }

  html = html.slice(0, end + '</html>'.length).trim();

  if (!/<html[\s>]/i.test(html) ||
      !/<body[\s>]/i.test(html) ||
      !/<\/body\s*>/i.test(html) ||
      !/<\/html\s*>$/i.test(html)) {
    throw new Error(
      'AI returned invalid HTML structure. Please try again.'
    );
  }

  if (html.length > 200_000) {
    throw new Error(
      'Generated page was too large. Try a smaller request.'
    );
  }

  return html;
}

const baseInstructions = `You are ERODE, an expert website and web-app prototype builder. Return ONLY one complete standalone HTML document beginning with <!doctype html> and ending with </html>. Include all CSS and JavaScript inline. Make the result responsive, accessible, polished, and tailored to the user's request. Use safe placeholder content for payment, sign-in, database, and external integrations. Never include API keys or secrets.`;

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'ERODE backend',
    apiKeyConfigured: Boolean(process.env.OPENAI_API_KEY),
    model: MODEL
  });
});

app.post('/api/generate', aiLimiter, async (req, res, next) => {
  try {
    const prompt = requiredText(req.body.prompt, 'Prompt');
    const mode = typeof req.body.mode === 'string' ? req.body.mode : 'website';
    const category = typeof req.body.category === 'string' ? req.body.category : 'general';
    const layout = typeof req.body.layout === 'string' ? req.body.layout : 'modern';

    const client = getClient();
    const response = await client.responses.create({
      model: MODEL,
      instructions: baseInstructions,
      input: `Create a ${mode}. Category: ${category}. Visual direction: ${layout}. User's brief: ${prompt}`,
      max_output_tokens: 12000
    });
if (response.status !== 'completed') {
  throw new Error(
    `AI response incomplete: ${response.incomplete_details?.reason || response.status}. Try a smaller prompt.`
  );
}
    res.json({ html: extractHtml(response.output_text), model: MODEL });
  } catch (err) {
    next(err);
  }
});

app.post('/api/edit', aiLimiter, async (req, res, next) => {
  try {
    const prompt = requiredText(req.body.prompt, 'Edit instructions');
    const currentHtml = requiredText(req.body.html, 'Current HTML', 200000);

    const client = getClient();
    const response = await client.responses.create({
      model: MODEL,
      instructions: baseInstructions,
      input: `Improve this existing website according to these instructions: ${prompt}\n\nExisting HTML:\n${currentHtml}`,
      max_output_tokens: 12000
    });
if (response.status !== 'completed') {
  throw new Error(
    `AI response incomplete: ${response.incomplete_details?.reason || response.status}. Try a smaller prompt.`
  );
}
    res.json({ html: extractHtml(response.output_text), model: MODEL });
  } catch (err) {
    next(err);
  }
});

app.use((err, req, res, next) => {
  console.error('[ERODE]', err?.status || '', err?.message || 'Unknown error');

  let message = err?.message || 'Something went wrong.';
  if (err?.status === 401) message = 'API key invalid. Check your .env file.';
  else if (err?.status === 429) message = 'AI API rate or billing limit reached.';
  else if (err?.status >= 500 && !String(message).startsWith('AI')) {
    message = 'AI service request failed. Check the model setting, API account, and internet connection.';
  }

  res.status(err?.status >= 400 && err?.status < 600 ? err.status : 500)
    .json({ error: message });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`ERODE is running at http://localhost:${PORT}`);
  console.log(`Model: ${MODEL}`);
});
