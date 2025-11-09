require('dotenv').config();

const express = require('express');
const cors = require('cors');
const LaunchDarkly = require('@launchdarkly/node-server-sdk');
const { initAi } = require('@launchdarkly/server-sdk-ai');
const OpenAI = require('openai');

const REQUIRED_ENV_VARS = ['LAUNCHDARKLY_SDK_KEY', 'OPENAI_API_KEY'];

function assertEnv() {
  const missing = REQUIRED_ENV_VARS.filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}

function applyTemplate(template, variables = {}) {
  if (typeof template !== 'string') {
    return '';
  }
  return template.replace(/\{\{\s*([^}]+)\s*\}\}/g, (_, key) => {
    const value = variables[key.trim()];
    return value === undefined || value === null ? '' : String(value);
  });
}

const DEFAULT_SYSTEM_PROMPT =
  'You are a helpful music recommendation assistant.';
const DEFAULT_USER_PROMPT =
  'Provide personalized music recommendations for the listener.';

const DEFAULT_AI_CONFIG = {
  enabled: true,
  model: {
    name: 'gpt-4o-mini',
    parameters: {
      temperature: 0.7,
    },
  },
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  promptTemplate: DEFAULT_USER_PROMPT,
  messages: [
    { role: 'system', content: DEFAULT_SYSTEM_PROMPT },
    { role: 'user', content: DEFAULT_USER_PROMPT },
  ],
};

async function main() {
  assertEnv();

  const allowedOriginsEnv = process.env.CLIENT_ORIGIN ?? 'http://localhost:3000';
  const allowedOrigins = allowedOriginsEnv
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const app = express();
  app.use(
    cors({
      origin(requestOrigin, callback) {
        if (!requestOrigin) {
          return callback(null, true);
        }
        if (allowedOrigins.includes(requestOrigin)) {
          return callback(null, true);
        }
        console.warn(`Blocked CORS origin: ${requestOrigin}`);
        return callback(
          new Error(`CORS: Origin ${requestOrigin} is not allowed.`)
        );
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use((_, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const ldClient = LaunchDarkly.init(process.env.LAUNCHDARKLY_SDK_KEY, {
    application: { id: 'music-rec-server' },
  });

  const ldAiClient = initAi(ldClient);
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

  await ldClient.waitForInitialization();
  console.log('LaunchDarkly client initialized.');

  const FLAG_KEY = 'music-recommendation';

  app.post('/api/music-recommendations', async (req, res) => {
    try {
      const { ldContext, variables = {}, modelPreference, genres } = req.body || {};

      console.log('Incoming request payload:', {
        genres,
        variablesKeys: variables ? Object.keys(variables) : [],
      });

      if (!ldContext || typeof ldContext !== 'object') {
        return res
          .status(400)
          .json({ error: 'Missing LaunchDarkly context (ldContext).' });
      }

      const genreList = Array.isArray(genres) ? genres : [];
      const variablesWithGenres = {
        ...variables,
        genres: genreList.join(', '),
      };

      const aiConfig = await ldAiClient.config(
        FLAG_KEY,
        ldContext,
        DEFAULT_AI_CONFIG,
        variablesWithGenres
      );

      const { tracker, ...aiConfigWithoutTracker } = aiConfig || {};
      console.dir(
        {
          aiConfig: {
            ...aiConfigWithoutTracker,
            tracker: tracker
              ? {
                  configurationKey: tracker.configurationKey,
                  variation: tracker.variation,
                }
              : undefined,
          },
        },
        { depth: 8, colors: false }
      );

      if (!aiConfig) {
        return res.status(404).json({
          error: `AI config flag '${FLAG_KEY}' not found or returned no data.`,
        });
      }

      if (aiConfig.enabled === false) {
        return res.status(403).json({
          error: 'AI config is disabled.',
        });
      }

      const modelName =
        modelPreference ||
        aiConfig.model?.name ||
        aiConfig.model ||
        DEFAULT_AI_CONFIG.model.name;

      if (!modelName) {
        return res.status(400).json({
          error:
            'No supported OpenAI model found in LaunchDarkly AI config. Expected models like gpt-4-turbo or gpt-4o-mini.',
        });
      }

      const systemPrompt = applyTemplate(
        aiConfig.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
        variablesWithGenres
      );

      const userPromptTemplate =
        aiConfig.promptTemplate ?? aiConfig.prompt ?? DEFAULT_USER_PROMPT;

      const userPrompt = applyTemplate(
        userPromptTemplate,
        variablesWithGenres
      );

      let messages = [];

      if (Array.isArray(aiConfig.messages) && aiConfig.messages.length > 0) {
        messages = aiConfig.messages
          .map((msg) => ({
            role: msg.role,
            content: applyTemplate(msg.content, variablesWithGenres),
          }))
          .filter((msg) => msg.role && msg.content);
      }

      if (!messages.length) {
        messages = [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: applyTemplate(userPrompt, variablesWithGenres),
          },
        ];
      }

      if (!messages.some((msg) => msg.role === 'system')) {
        messages.unshift({ role: 'system', content: systemPrompt });
      }

      const completion = await openai.chat.completions.create({
        model: modelName,
        messages,
        ...(aiConfig.model?.parameters || {}),
      });

      const choice = completion.choices?.[0];
      const recommendedText =
        (typeof choice?.message?.content === 'string'
          ? choice.message.content.trim()
          : undefined) ||
        '';

      res.json({
        recommendation:
          recommendedText ||
          'Sorry, I could not generate a music recommendation at this time.',
        model: modelName,
        prompt: {
          system: systemPrompt,
          user: userPrompt,
          messages,
        },
        response: recommendedText,
        usage: completion.usage,
      });
    } catch (error) {
      console.error('Error handling /api/music-recommendations:', error);
      res.status(500).json({
        error: 'Failed to generate music recommendations.',
        details: error.message,
      });
    }
  });

  const port = process.env.PORT || 3001;
  app.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
  });
}

main().catch((error) => {
  console.error('Server failed to start:', error);
  process.exit(1);
});

