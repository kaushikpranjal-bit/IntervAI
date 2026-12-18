const { z } = require('zod');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5001),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/intervai'),
  REDIS_URL: z.string().optional().default(''),
  REDIS_ENABLED: z.enum(['true', 'false']).optional().default('false'),
  JWT_SECRET: z.string().optional().default(''),
  JWT_REFRESH_SECRET: z.string().optional().default(''),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional().default('false'),
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).optional().default('lax'),
  ALLOW_LAN_ORIGINS: z.enum(['true', 'false']).optional().default('true'),
  CLIENT_URL: z.string().default('http://localhost:5179'),
  PUBLIC_CLIENT_URL: z.string().optional().default(''),
  AI_MONITORING_URL: z.string().default('http://localhost:5050'),
  AI_SERVICE_TOKEN: z.string().optional().default(''),
  JUDGE0_API_URL: z.string().default('https://ce.judge0.com'),
  JUDGE0_API_KEY: z.string().optional().default(''),
  JUDGE0_API_HOST: z.string().default('judge0-ce.p.rapidapi.com'),
  JUDGE0_MAX_CONCURRENT: z.coerce.number().int().min(1).max(50).default(5),
  JUDGE0_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  TURN_SERVER_URL: z.string().optional().default(''),
  TURN_SECRET: z.string().optional().default(''),
  TURN_CREDENTIAL_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  AI_DAILY_QUOTA_STUDENT: z.coerce.number().int().min(1).default(50),
  AI_DAILY_QUOTA_COMPANY: z.coerce.number().int().min(1).default(250),
  CODING_EXEC_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(30),
  REQUIRE_EMAIL_VERIFICATION: z.enum(['true', 'false']).optional().default('false'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).optional().default('false'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().optional().default(''),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info')
});

function validateEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const config = parsed.data;
  if (config.NODE_ENV === 'production') {
    const missing = [];
    if (!config.JWT_SECRET || config.JWT_SECRET.length < 32) {
      missing.push('JWT_SECRET (must be at least 32 characters in production)');
    }
    if (!config.JWT_REFRESH_SECRET || config.JWT_REFRESH_SECRET.length < 32) {
      missing.push('JWT_REFRESH_SECRET (must be at least 32 characters in production)');
    }
    if (config.JWT_SECRET && config.JWT_REFRESH_SECRET && config.JWT_SECRET === config.JWT_REFRESH_SECRET) {
      missing.push('JWT_REFRESH_SECRET (must be distinct from JWT_SECRET)');
    }
    if (!rawEnv.MONGODB_URI) {
      missing.push('MONGODB_URI');
    }
    if (!config.AI_SERVICE_TOKEN) {
      missing.push('AI_SERVICE_TOKEN');
    }
    if (missing.length > 0) {
      throw new Error(`Production startup blocked due to missing/weak env vars: ${missing.join(', ')}`);
    }
  }

  return config;
}

module.exports = {
  envSchema,
  validateEnv
};
