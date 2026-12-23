import express from 'express';
import cors from 'cors';
import multer from 'multer';
import dotenv from 'dotenv';
import OpenAI from 'openai';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
const client = API_KEY ? new OpenAI({ apiKey: API_KEY }) : null;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});

function requireAI(res) {
  if (!client) {
    res.status(503).json({ error: 'AI API kaliti sozlanmagan.' });
    return false;
  }
  return true;
}

app.get('/', (req, res) => {
  res.json({ service: 'SmartI Backend', status: 'online' });
});

app.get('/api/smarti/chat', (req, res) => {
  res.json({ ok: true, service: 'SmartI' });
});

app.post('/api/smarti/chat', async (req, res) => {
  if (!requireAI(res)) return;

  const { message, style = 'auto', language = 'uz' } = req.body || {};

  if (!message || typeof message !== 'string') {
    return res.status(400).json({ error: 'Savol yuborilmadi.' });
  }

  try {
    const result = await client.responses.create({
      model: MODEL,
      instructions: `Sen SmartI nomli yordamchisan.
Javob tiling: ${language}.
Javob uslubi: ${style}.
Tabiiy, samimiy va xilma-xil javob ber.
Faktlarni to‘qib chiqarma.
Kim yaratganini so‘rasa: Nematullayev Fayzullo deb javob ber.`,
      input: message
    });

    res.json({ reply: result.output_text || 'Javob olinmadi.' });
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: 'AI javobida xatolik.' });
  }
});

app.post('/api/smarti/transcribe', upload.single('file'), async (req, res) => {
  if (!requireAI(res)) return;
  if (!req.file) return res.status(400).json({ error: 'Audio topilmadi.' });

  try {
    const form = new FormData();
    form.append(
      'file',
      new Blob([req.file.buffer], {
        type: req.file.mimetype || 'audio/webm'
      }),
      req.file.originalname || 'voice.webm'
    );
    form.append('model', 'whisper-1');

    const response = await fetch(
      'https://api.openai.com/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${API_KEY}` },
        body: form
      }
    );

    const data = await response.json();
    if (!response.ok) throw new Error('Transkripsiya xatosi');

    res.json({ transcript: data.text || '' });
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: 'Ovoz matnga aylantirilmadi.' });
  }
});

app.post('/api/smarti/media', upload.single('file'), async (req, res) => {
  if (!requireAI(res)) return;
  if (!req.file) return res.status(400).json({ error: 'Fayl topilmadi.' });

  const mime = req.file.mimetype || '';

  try {
    const content = [];

    if (mime.startsWith('image/')) {
      const url = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
      content.push({
        type: 'input_image',
        image_url: url,
        detail: 'high'
      });
    } else if (mime.startsWith('video/')) {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'smarti-'));

      try {
        const input = path.join(dir, 'video.mp4');
        await fs.writeFile(input, req.file.buffer);

        await new Promise((resolve, reject) => {
          const child = spawn(ffmpegPath, [
            '-i', input,
            '-vf', 'fps=1/5,scale=768:-1',
            '-frames:v', '6',
            path.join(dir, 'frame-%02d.jpg')
          ]);

          child.on('error', reject);
          child.on('close', code =>
            code === 0 ? resolve() : reject(new Error('Video error'))
          );
        });

        const frames = (await fs.readdir(dir))
          .filter(name => name.endsWith('.jpg'))
          .sort();

        for (const name of frames) {
          const buffer = await fs.readFile(path.join(dir, name));
          content.push({
            type: 'input_image',
            image_url: `data:image/jpeg;base64,${buffer.toString('base64')}`
          });
        }
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    } else {
      return res.status(415).json({ error: 'Rasm yoki video yuboring.' });
    }

    content.push({
      type: 'input_text',
      text: 'Media mazmunini tahlil qil va foydali izoh ber. Ko‘rinmagan narsalarni taxmin qilma.'
    });

    const result = await client.responses.create({
      model: MODEL,
      input: [{ role: 'user', content }]
    });

    res.json({ reply: result.output_text || 'Tahlil bajarilmadi.' });
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: 'Media tahlilida xatolik.' });
  }
});

app.listen(PORT, () => {
  console.log(`SmartI server ${PORT} portda ishlayapti.`);
});
