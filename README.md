# MusicRec Express Server

Express server that retrieves LaunchDarkly AI configuration for the `music-recommendation` flag and orchestrates OpenAI completions for the Vite frontend.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Configure environment variables (e.g. in `.env`):
   ```
   LAUNCHDARKLY_SDK_KEY=your-launchdarkly-server-sdk-key
   OPENAI_API_KEY=your-openai-api-key
   PORT=3001
   ```

   The server validates `LAUNCHDARKLY_SDK_KEY` and `OPENAI_API_KEY` on startup.

3. Start the server:
   ```bash
   npm run dev
   ```

## API

- `POST /api/music-recommendations`

  Request body:
  ```json
  {
    "ldContext": { "kind": "user", "key": "user-key", "...": "..." },
    "variables": { "name": "Ada", "genre": "lofi" },
    "modelPreference": "gpt-4-turbo"
  }
  ```

  - `ldContext` is the LaunchDarkly context used to evaluate the `music-recommendation` AI config.
  - `variables` replace `{{variableName}}` placeholders in LaunchDarkly prompts.
  - `modelPreference` (optional) requests a specific model. Falls back to `gpt-4-turbo`, then `gpt-4.1-mini`.

  Response:
  ```json
  {
    "model": "gpt-4-turbo",
    "prompt": {
      "system": "You are a helpful music recommendation assistant.",
      "user": "..."
    },
    "response": "Generated recommendation text",
    "usage": { "prompt_tokens": 123, "completion_tokens": 45, "total_tokens": 168 }
  }
  ```


