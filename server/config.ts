import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname);
export const PROJECT_ROOT = path.resolve(__dirname, '..');

export const CONFIG = {
  port: Number(process.env.PORT || 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  dbPath: path.resolve(PROJECT_ROOT, process.env.DB_PATH || './data/twiggy.db'),
  dataDir: path.resolve(SERVER_ROOT, 'data'),
  tokenSecret: process.env.TOKEN_SECRET || 'twiggy-genie-dev-secret-2026',
  confirmationTtlMs: 10 * 60 * 1000, // 10 minutes
  highValueThreshold: 2000, // M5: re-confirm above ₹2,000
  freeDeliveryThreshold: 499,
  deliveryFee: 29,
  taxRate: 0.05,
  orderSimStepMs: Number(process.env.ORDER_SIM_STEP_MS || 6000),
  llmProvider: (process.env.LLM_PROVIDER || 'auto').toLowerCase(),
  llmModel: process.env.LLM_MODEL || '',
  llmBaseUrl: process.env.LLM_BASE_URL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openaiApiKey: process.env.OPENAI_API_KEY || ''
};

export const CITY_CENTERS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: {
    lat: 12.968,
    lng: 77.5871,
    defaultAddress: '42, 12th Main, Indiranagar, Bengaluru 560038'
  },
  Mumbai: {
    lat: 19.059,
    lng: 72.8782,
    defaultAddress: '18, Pali Hill, Bandra West, Mumbai 400050'
  },
  Delhi: {
    lat: 28.6225,
    lng: 77.2146,
    defaultAddress: '7, Connaught Place Inner Circle, New Delhi 110001'
  },
  Hyderabad: {
    lat: 17.3892,
    lng: 78.4804,
    defaultAddress: '104, Jubilee Hills Road 36, Hyderabad 500033'
  },
  Chennai: {
    lat: 13.0689,
    lng: 80.2747,
    defaultAddress: '15, Khader Nawaz Khan Rd, Nungambakkam, Chennai 600006'
  },
  Pune: {
    lat: 18.5116,
    lng: 73.8745,
    defaultAddress: '21, Lane 6, Koregaon Park, Pune 411001'
  }
};

export function resolveCity(raw?: string): string {
  if (!raw) return 'Bengaluru';
  const cleaned = raw.trim().toLowerCase();
  const alias: Record<string, string> = {
    bangalore: 'Bengaluru',
    bengaluru: 'Bengaluru',
    blr: 'Bengaluru',
    bombay: 'Mumbai',
    mumbai: 'Mumbai',
    'new delhi': 'Delhi',
    delhi: 'Delhi',
    hyd: 'Hyderabad',
    hyderabad: 'Hyderabad',
    madras: 'Chennai',
    chennai: 'Chennai',
    pune: 'Pune'
  };
  return alias[cleaned] || Object.keys(CITY_CENTERS).find((c) => c.toLowerCase() === cleaned) || 'Bengaluru';
}
