import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import ExternalAPI from '@server/api/externalapi';
import type { PlexWatchlistItem } from '@server/api/plextv';
import PlexTvAPI from '@server/api/plextv';
import { getRepository } from '@server/datasource';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import watchlistSync from '@server/lib/watchlistsync';
import { checkUser } from '@server/middleware/auth';
import { setupTestDb } from '@server/test/db';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import discoverRoutes from './discover';
import requestRoutes from './request';
import searchRoutes from './search';

const ENGLISH_MOVIE = 101;
const FRENCH_MOVIE = 202;

const languages: Record<number, string> = {
  [ENGLISH_MOVIE]: 'en',
  [FRENCH_MOVIE]: 'fr',
};

const listResult = {
  page: 1,
  total_pages: 1,
  total_results: 3,
  results: [
    ...[ENGLISH_MOVIE, FRENCH_MOVIE].map((id) => ({
      id,
      media_type: 'movie',
      original_language: languages[id],
      genre_ids: [],
    })),
    { id: 303, media_type: 'person', known_for: [] },
  ],
};

// get is a prototype method unlike getMovie, and replaces the cache lookup too
mock.method(
  ExternalAPI.prototype as unknown as {
    get: (endpoint: string) => Promise<unknown>;
  },
  'get',
  async (endpoint: string) => {
    if (endpoint === '/search/multi' || endpoint === '/trending/all/day') {
      return structuredClone(listResult);
    }

    const id = Number(endpoint.replace(/^\/movie\//, ''));

    if (!languages[id]) {
      throw new Error(`Unstubbed external endpoint: ${endpoint}`);
    }

    return {
      id,
      original_language: languages[id],
      genres: [],
      keywords: { keywords: [] },
      external_ids: {},
      // Skips getMovie's localized fallback call
      videos: { results: [{ type: 'Trailer', key: 'trailer' }] },
    };
  }
);

let watchlistItems: PlexWatchlistItem[] = [];

Object.defineProperty(PlexTvAPI.prototype, 'getWatchlist', {
  get() {
    return async () => ({
      offset: 0,
      size: 20,
      totalSize: watchlistItems.length,
      items: watchlistItems,
    });
  },
  set() {},
  configurable: true,
});

mock.method(MediaRequest, 'sendNotification', async () => undefined);

let app: Express;

before(() => {
  app = express();
  app.use(express.json());
  app.use(
    session({ secret: 'test-secret', resave: false, saveUninitialized: false })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/discover', discoverRoutes);
  app.use('/request', requestRoutes);
  app.use('/search', searchRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res.status(err.status ?? 500).json({ message: err.message });
    }
  );
});

setupTestDb();

function configure(restrict: boolean): void {
  const { main } = getSettings();
  main.restrictOriginalLanguage = restrict;
  main.originalLanguage = 'en';
}

beforeEach(() => {
  watchlistItems = [];
});

afterEach(() => {
  const { main } = getSettings();
  main.restrictOriginalLanguage = false;
  main.originalLanguage = '';
});

async function loginAs(email: string) {
  getSettings().main.localLogin = true;
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

for (const path of ['/search?query=test', '/discover/trending']) {
  describe(`GET ${path}`, () => {
    it('hides other original languages when restricted', async () => {
      configure(true);
      const agent = await loginAs('demo@seerr.dev');

      const res = await agent.get(path);

      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(
        res.body.results.map((result: { id: number }) => result.id),
        [ENGLISH_MOVIE, 303]
      );
    });

    it('returns every result when not restricted', async () => {
      configure(false);
      const agent = await loginAs('demo@seerr.dev');

      const res = await agent.get(path);

      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(
        res.body.results.map((result: { id: number }) => result.id),
        [ENGLISH_MOVIE, FRENCH_MOVIE, 303]
      );
    });
  });
}

describe('POST /request with an original language restriction', () => {
  async function requestMovie(email: string, mediaId: number) {
    const agent = await loginAs(email);
    return agent.post('/request').send({ mediaType: 'movie', mediaId });
  }

  it('rejects a disallowed title', async () => {
    configure(true);

    const res = await requestMovie('demo@seerr.dev', FRENCH_MOVIE);

    assert.strictEqual(res.status, 403);
    assert.match(res.body.message, /original language/);
    assert.strictEqual(await getRepository(MediaRequest).count(), 0);
  });

  it('accepts an allowed title', async () => {
    configure(true);

    const res = await requestMovie('demo@seerr.dev', ENGLISH_MOVIE);

    assert.strictEqual(res.status, 201);
  });

  it('rejects a disallowed title for admins too', async () => {
    configure(true);

    const res = await requestMovie('admin@seerr.dev', FRENCH_MOVIE);

    assert.strictEqual(res.status, 403);
    assert.strictEqual(await getRepository(MediaRequest).count(), 0);
  });

  it('does not block anything when not restricted', async () => {
    configure(false);

    const res = await requestMovie('demo@seerr.dev', FRENCH_MOVIE);

    assert.strictEqual(res.status, 201);
  });
});

describe('Watchlist sync with an original language restriction', () => {
  it('skips disallowed titles and requests the rest', async () => {
    configure(true);

    const userRepository = getRepository(User);
    const user = await userRepository.findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });
    user.plexToken = 'test-plex-token';
    user.permissions = Permission.REQUEST | Permission.AUTO_REQUEST;
    await userRepository.save(user);
    await getRepository(UserSettings).save(
      new UserSettings({ user, watchlistSyncMovies: true })
    );

    watchlistItems = [FRENCH_MOVIE, ENGLISH_MOVIE].map((tmdbId) => ({
      ratingKey: `rk-${tmdbId}`,
      tmdbId,
      title: `Movie ${tmdbId}`,
      type: 'movie',
    }));

    await watchlistSync.syncWatchlist();

    const requests = await getRepository(MediaRequest).find({
      relations: { media: true },
    });
    assert.deepStrictEqual(
      requests.map((r) => r.media.tmdbId),
      [ENGLISH_MOVIE]
    );
  });
});
