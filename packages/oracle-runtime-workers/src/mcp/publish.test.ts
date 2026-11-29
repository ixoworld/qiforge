import { createExecutionContext } from 'cloudflare:test';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { describe, expect, it, vi } from 'vitest';
import { WeatherPlugin, createOracleWorker } from '../index';
import { weatherSkills } from '../core/plugins/weather/skills/bundle';
import { makeEnv } from '../core/test-fixtures';
import type { OracleWorkerEnv } from '../do/contracts';
import { publishPublicMcp } from './publish';

const origin = 'http://localhost:8787';
const url = new URL('/mcp', origin);
const selection = {
  weather: { skills: ['weather-brief'], tools: ['get_weather_forecast'] },
};

function oracle() {
  const env = makeEnv({
    WEATHER_DEFAULT_UNITS: 'fahrenheit',
  }) as unknown as OracleWorkerEnv;
  const worker = createOracleWorker({
    config: { name: 'Weather example' },
    plugins: [new WeatherPlugin(weatherSkills)],
    publicMcp: publishPublicMcp({ origins: [origin], plugins: selection }),
  });
  const fetch = (request: Request) =>
    worker.fetch(request, env, createExecutionContext());
  const connect = async (legacy = false) => {
    const client = new Client(
      { name: 'weather-test', version: '1' },
      {
        versionNegotiation: { mode: legacy ? 'legacy' : { pin: '2026-07-28' } },
      },
    );
    const transport = new StreamableHTTPClientTransport(url, {
      fetch: async (input, init) => fetch(new Request(input, init)),
    });
    await client.connect(transport);
    return client;
  };
  return { connect, fetch, core: worker.core(env) };
}

describe('public Weather MCP endpoint', () => {
  it('discovers and verifies the packaged skill and its reference through the SDK', async () => {
    const client = await oracle().connect();
    try {
      const skills = new SkillsClient(client);
      const { skills: entries } = await skills.list();
      expect(entries).toHaveLength(1);
      const entry = entries[0]!;
      expect(entry.uri).toBe('skill://weather/weather-brief/SKILL.md');
      expect((await skills.get(entry.uri)).skill).toEqual(entry);
      for (const [path, text] of Object.entries(
        weatherSkills['weather-brief']!,
      )) {
        expect(await skills.read(entry, path)).toMatchObject({
          verified: true,
          text,
        });
      }
      await expect(skills.read(entry, 'unlisted.md')).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it.each([false, true])(
    'calls only the public forecast with configured units (legacy=%s)',
    async (legacy) => {
      const client = await oracle().connect(legacy);
      const upstream = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          Response.json({
            results: [{ name: 'Berlin', latitude: 52.5, longitude: 13.4 }],
          }),
        )
        .mockResolvedValueOnce(
          Response.json({
            daily: {
              time: ['2026-11-29'],
              temperature_2m_max: [50],
              temperature_2m_min: [39],
              weathercode: [0],
            },
          }),
        );
      try {
        expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
          'get_weather_forecast',
        ]);
        const result = await client.callTool({
          name: 'get_weather_forecast',
          arguments: { city: 'Berlin', days: 1 },
        });
        expect(result.content).toEqual([
          { type: 'text', text: expect.stringContaining('"city":"Berlin"') },
        ]);
        const forecastUrl = new URL(String(upstream.mock.calls[1]?.[0]));
        expect(Object.fromEntries(forecastUrl.searchParams)).toMatchObject({
          temperature_unit: 'fahrenheit',
          timezone: 'auto',
          forecast_days: '1',
        });
      } finally {
        upstream.mockRestore();
        await client.close();
      }
    },
  );

  it('keeps normal shell and gateway behavior when publication is omitted', async () => {
    const ensureStarted = vi.fn(async () => undefined);
    const env = makeEnv({
      MATRIX_GATEWAY: {
        idFromName: () => 'gateway',
        get: () => ({ ensureStarted }),
      },
    }) as unknown as OracleWorkerEnv;
    const worker = createOracleWorker({
      config: { name: 'Ordinary oracle' },
      plugins: [new WeatherPlugin()],
    });
    const health = await worker.fetch(
      new Request(new URL('/health', origin)),
      env,
      createExecutionContext(),
    );
    expect(await health.json()).toMatchObject({ status: 'ok' });
    const mcp = await worker.fetch(
      new Request(url),
      env,
      createExecutionContext(),
    );
    expect(mcp.status).toBe(401);
    expect(ensureStarted).toHaveBeenCalledTimes(2);
  });

  it('restricts request origins and refuses publication of native-only tools', async () => {
    const { fetch, core } = oracle();
    expect(
      (
        await fetch(
          new Request(url, { headers: { Origin: 'https://other.example' } }),
        )
      ).status,
    ).toBe(403);
    expect((await fetch(new Request('https://other.example/mcp'))).status).toBe(
      403,
    );
    expect(() =>
      publishPublicMcp({
        origins: [origin],
        plugins: { weather: { tools: ['get_current_weather'] } },
      })(core),
    ).toThrow('Unknown public MCP tool');
  });
});
