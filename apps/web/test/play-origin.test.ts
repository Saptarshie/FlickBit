import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { hostnameOf, isLocalOrigin, playOriginFor } from '../src/lib/play-origin';

const saved = { ...process.env };

beforeEach(() => {
  delete process.env.PLAY_ORIGIN;
  delete process.env.NEXT_PUBLIC_PLAY_ORIGIN;
});

afterEach(() => {
  process.env = { ...saved };
});

describe('hostnameOf', () => {
  it('drops the port, including from an IPv6 literal', () => {
    expect(hostnameOf('192.168.0.189:3000')).toBe('192.168.0.189');
    expect(hostnameOf('localhost')).toBe('localhost');
    expect(hostnameOf('[::1]:3000')).toBe('[::1]');
    expect(hostnameOf('')).toBe('localhost');
    expect(hostnameOf(undefined)).toBe('localhost');
  });
});

describe('playOriginFor', () => {
  it('mirrors the host the request arrived on, so a phone can reach the worker', () => {
    // The reported failure: the feed handed the phone http://localhost:3001 and the
    // phone asked itself for the artifact, so the frame stayed blank.
    expect(playOriginFor('192.168.0.189:3000')).toBe('http://192.168.0.189:3001');
    expect(playOriginFor('10.0.0.7:3000')).toBe('http://10.0.0.7:3001');
  });

  it('still uses localhost on the machine that runs the server', () => {
    expect(playOriginFor('localhost:3000')).toBe('http://localhost:3001');
    expect(playOriginFor(undefined)).toBe('http://localhost:3001');
  });

  it('honours a configured public origin instead of the request host', () => {
    process.env.NEXT_PUBLIC_PLAY_ORIGIN = 'https://play.flickbit.app';
    expect(playOriginFor('192.168.0.189:3000')).toBe('https://play.flickbit.app');
  });

  it('treats a configured localhost origin as unset, because it only works on this box', () => {
    process.env.NEXT_PUBLIC_PLAY_ORIGIN = 'http://localhost:3001';
    expect(playOriginFor('192.168.0.189:3000')).toBe('http://192.168.0.189:3001');
  });

  it('strips a trailing slash so URLs never become //v/', () => {
    process.env.PLAY_ORIGIN = 'https://play.flickbit.app/';
    expect(playOriginFor('x:3000')).toBe('https://play.flickbit.app');
  });
});

describe('isLocalOrigin', () => {
  it('knows which origins only work on one machine', () => {
    expect(isLocalOrigin('http://localhost:3001')).toBe(true);
    expect(isLocalOrigin('http://127.0.0.1:3001')).toBe(true);
    expect(isLocalOrigin('https://play.flickbit.app')).toBe(false);
    expect(isLocalOrigin('not a url')).toBe(false);
  });
});
