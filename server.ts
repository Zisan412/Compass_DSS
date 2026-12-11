import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface InventoryContextItem {
  name: string;
  skuCode: string;
  category: string;
  supplier: string;
  currentStock: number;
  demand15d: number;
  status: string;
  recommendedQty: number;
  unitCost: number;
  costChangePct?: number;
  estOrderValue: number;
  excessValue: number;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/advisor', async (req, res) => {
    try {
      const body = req.body as {
        question?: string;
        companyName?: string;
        inventoryContext?: InventoryContextItem[];
      };

      const question = (body.question || '').trim();
      if (!question) {
        res.status(400).json({ error: 'Please enter a question for Stock Advisor.' });
        return;
      }

      const companyName = body.companyName || 'ABC Electronics';
      const items = Array.isArray(body.inventoryContext) ? body.inventoryContext : [];

      const ai = getGeminiClient();

      const systemInstruction = `You are Compass Stock Advisor for ${companyName}, an electronics & appliances retailer using Tally/CSV inventory records.
Answer in clear, concise plain English (2-4 sentences). Use Indian Rupee formatting (₹) with commas when citing currency.
Ground every fact strictly in the inventory ledger provided below and the Oct 2026 summary (6-month sales ₹ 8,42,000, +18% growth led by May–June surge in LED Bulb 9W and Power & Backup, 4.2x inventory turnover).
Do not use markdown bullet lists or headers—write crisp, editorial paragraphs.`;

      const prompt = `Inventory Ledger (${items.length} SKUs):
${JSON.stringify(items)}

Owner's Question: ${question}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const answer = (response.text || '').trim();
      if (!answer) {
        res.status(502).json({ error: 'Received an empty response from the advisor model.' });
        return;
      }

      res.json({ answer });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock Advisor request failed.';
      const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
      res.status(status).json({ error: message });
    }
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Compass server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
