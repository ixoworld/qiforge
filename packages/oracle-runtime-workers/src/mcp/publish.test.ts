import { createExecutionContext } from 'cloudflare:test';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { describe, expect, it, vi } from 'vitest';
import {
  WeatherPlugin,
  createOracleWorker,
  type CreateOracleWorkerOptions,
} from '../index';
import { weatherSkills } from '../core/plugins/weather/skills/bundle';
import { makeEnv } from '../core/test-fixtures';
import type { OracleWorkerEnv } from '../do/contracts';
import { publishPublicMcp } from './publish';

const origin = 'http://localhost:8787';
const url = new URL('/mcp', origin);
const selection = {
  weather: { skills: ['weather-brief'], tools: ['get_weather_forecast'] },
};

function oracle(overrides: Record<string, unknown> = {}) {
  const env = makeEnv({
    WEATHER_DEFAULT_UNITS: 'fahrenheit',
    ...overrides,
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

  it('restricts request origins', async () => {
    const { fetch } = oracle();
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
  });

  it('limits every /mcp request per client IP in RATE_LIMIT', async () => {
    const keys: string[] = [];
    const { fetch } = oracle({
      RATE_LIMIT: {
        limit: async ({ key }: { key: string }) => {
          keys.push(key);
          return { success: false };
        },
      },
    });
    const refused = await fetch(
      new Request(url, { headers: { 'CF-Connecting-IP': '203.0.113.7' } }),
    );
    expect(refused.status).toBe(429);
    expect(keys).toEqual(['did:ixo:oracle1|mcp|203.0.113.7']);
    // Refused before the origin check: a forbidden origin spends budget too.
    expect(
      (
        await fetch(
          new Request(url, {
            headers: {
              'CF-Connecting-IP': '203.0.113.7',
              Origin: 'https://other.example',
            },
          }),
        )
      ).status,
    ).toBe(429);
    // Without a client IP (local runs) nothing is limited, as on the shell.
    expect((await fetch(new Request(url))).status).not.toBe(429);
    expect(keys).toHaveLength(2);
  });

  it('fails a bad selection at module load, before any env exists', () => {
    const worker = (
      publicMcp: Parameters<typeof publishPublicMcp>[0]['plugins'],
      opts: {
        plugins?: WeatherPlugin[];
        manifestOverrides?: CreateOracleWorkerOptions['manifestOverrides'];
      } = {},
    ) =>
      createOracleWorker({
        config: { name: 'Weather example' },
        plugins: opts.plugins ?? [new WeatherPlugin(weatherSkills)],
        ...(opts.manifestOverrides
          ? { manifestOverrides: opts.manifestOverrides }
          : {}),
        publicMcp: publishPublicMcp({ origins: [origin], plugins: publicMcp }),
      });
    expect(() =>
      publishPublicMcp({ origins: ['not a url'], plugins: selection }),
    ).toThrow();
    expect(() => worker({ weather: { skills: ['Weather_Brief'] } })).toThrow(
      'Invalid MCP skill name',
    );
    expect(() =>
      worker({
        weather: { tools: ['get_weather_forecast'] },
        other: { tools: ['get_weather_forecast'] },
      }),
    ).toThrow('Duplicate public MCP tool');
    expect(() => worker({ nowhere: { skills: ['weather-brief'] } })).toThrow(
      'Unknown MCP plugin: nowhere',
    );
    expect(() => worker(selection, { plugins: [new WeatherPlugin()] })).toThrow(
      'Missing bundled SKILL.md: weather/weather-brief',
    );
    expect(() =>
      worker(selection, {
        plugins: [
          new WeatherPlugin({
            'weather-brief': { 'SKILL.md': 'x', '../up': 'x' },
          }),
        ],
      }),
    ).toThrow('Invalid MCP skill path');
    expect(() =>
      worker(selection, {
        manifestOverrides: {
          weather: { requires: [{ resource: 'ixo:weather', action: 'read' }] },
        },
      }),
    ).toThrow('MCP plugin requires delegation: weather');
  });

  it('fails the core boot on a tool the plugin does not offer, and skips excluded plugins', () => {
    const env = makeEnv() as unknown as OracleWorkerEnv;
    const worker = createOracleWorker({
      config: { name: 'Weather example' },
      plugins: [new WeatherPlugin(weatherSkills)],
      publicMcp: publishPublicMcp({
        origins: [origin],
        plugins: { weather: { tools: ['get_current_weather'] } },
      }),
    });
    expect(() => worker.core(env)).toThrow(
      'Unknown public MCP tool: weather/get_current_weather',
    );
    const excluded = createOracleWorker({
      config: { name: 'Weather example' },
      plugins: [new WeatherPlugin(weatherSkills)],
      features: { weather: false },
      publicMcp: publishPublicMcp({ origins: [origin], plugins: selection }),
    });
    expect(excluded.core(env).excluded).toMatchObject([{ plugin: 'weather' }]);
  });
});
