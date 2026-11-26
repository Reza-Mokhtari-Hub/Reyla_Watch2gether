import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { initDatabase, createSafeSql, queryOne } from '../worker/db';
import {
  addPlaylistItem,
  getPlaylistItems,
  getPlaylistsMeta,
  movePlaylistItem,
  reorderPlaylistItem,
  reorderPlaylists,
} from '../worker/library';
import { handleLibraryReadRequest } from '../worker/libraryApi';
import { startWatchSession, saveHistorySession, clearWatchSession } from '../worker/history';
import { exportRoomData } from '../worker/backup';
import { getSortKeyMidpoint } from '../shared/syncMath';
import { classifyFavoriteStatus } from '../src/features/library/hooks/useFavorites';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class MockDurableObject {
    ctx: any;
    env: any;
    constructor(ctx: any, env: any) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

function createNodeSqlAdapter(db: DatabaseSync) {
  const rawSql = {
    exec(query: string, ...bindings: any[]) {
      const trimmed = query.trim();
      const stmt = db.prepare(trimmed);
      const isQuery = /^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(trimmed);

      if (isQuery) {
        const rows = stmt.all(...bindings) as any[];
        return {
          toArray: () => rows,
          next: () => (rows.length > 0 ? { done: false, value: rows[0] } : { done: true, value: undefined }),
        };
      }

      stmt.run(...bindings);
      return {
        toArray: () => [],
        next: () => ({ done: true, value: undefined }),
      };
    },
  };
  return createSafeSql(rawSql);
}

async function callReadApi(sql: any, urlStr: string, profileId: 1 | 2 | null = 1) {
  const req = new Request(urlStr, { method: 'GET' });
  const resp = handleLibraryReadRequest(req, new URL(urlStr), sql, profileId);
  if (!resp) return null;
  return {
    status: resp.status,
    body: (await resp.json()) as any,
  };
}

describe('Phase 2: Targeted Read APIs, Pagination, Favorites Hub, Drag & Drop, and Zero Export Polling', () => {
  let db: DatabaseSync;
  let sql: any;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    sql = createNodeSqlAdapter(db);
    initDatabase(sql);

    // Seed an extra playlist and a series
    sql.exec(
      'INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      'pl_romance',
      'عاشقانه',
      '❤️',
      'playlist',
      2000,
      1,
      1750000000
    );
    sql.exec(
      'INSERT INTO playlists (id, name, emoji, kind, sort_key, created_by, created_at, rev) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      'sr_dark',
      'Dark',
      '📺',
      'series',
      3000,
      2,
      1750000100
    );
  });

  afterEach(() => {
    db.close();
  });

  it('1. serves targeted /api/library scopes (meta, items, all) and rejects invalid query params', async () => {
    addPlaylistItem(
      sql,
      {
        id: 'it_1',
        playlistId: 'default-watch-later',
        kind: 'url',
        url: 'https://cdn.example.com/a.mp4',
        title: 'Inception',
      },
      1
    );
    addPlaylistItem(
      sql,
      {
        id: 'it_2',
        playlistId: 'pl_romance',
        kind: 'youtube',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        title: 'Before Sunrise',
      },
      2
    );

    const metaRes = await callReadApi(sql, 'https://reyla.example/api/library?scope=meta', 1);
    expect(metaRes?.status).toBe(200);
    expect(metaRes?.body.playlistsMeta.length).toBe(3);
    expect(metaRes?.body.items).toEqual([]);
    expect(metaRes?.body.totalCount).toBe(2);

    const itemsRes = await callReadApi(
      sql,
      'https://reyla.example/api/library?scope=items&listId=pl_romance',
      1
    );
    expect(itemsRes?.status).toBe(200);
    expect(itemsRes?.body.items.length).toBe(1);
    expect(itemsRes?.body.items[0].title).toBe('Before Sunrise');

    const allRes = await callReadApi(
      sql,
      'https://reyla.example/api/library?scope=all&mediaKind=youtube',
      1
    );
    expect(allRes?.status).toBe(200);
    expect(allRes?.body.items.length).toBe(1);
    expect(allRes?.body.items[0].id).toBe('it_2');

    // Validation checks -> 400
    expect((await callReadApi(sql, 'https://reyla.example/api/library?scope=bad_scope'))?.status).toBe(400);
    expect((await callReadApi(sql, 'https://reyla.example/api/library?scope=items'))?.status).toBe(400);
    expect((await callReadApi(sql, 'https://reyla.example/api/library?scope=all&limit=999'))?.status).toBe(400);
    expect((await callReadApi(sql, 'https://reyla.example/api/library?scope=all&cursor=abc'))?.status).toBe(400);
  });

  it('2. serves paginated /api/history with cursor, stats, activeOnly, and search without /api/export', async () => {
    for (let i = 1; i <= 5; i++) {
      const mid = i + 1;
      startWatchSession(sql, mid, 1750000000000 + i * 10000);
      const hid = saveHistorySession(
        sql,
        { id: mid, kind: 'url', title: `Film ${i}`, url: `https://cdn.example.com/${i}.mp4`, duration: 3600 },
        i === 5 ? 600 : 3600,
        i * 600,
        i !== 5,
        'segment',
        1750000005000 + i * 10000
      );
      if (i <= 2) {
        sql.exec('UPDATE history SET rating1 = 5, rating2 = 4 WHERE id = ?', hid);
      }
      clearWatchSession(sql);
    }

    // Page 1 (limit 2)
    const p1 = await callReadApi(sql, 'https://reyla.example/api/history?limit=2');
    expect(p1?.status).toBe(200);
    expect(p1?.body.items.map((x: any) => x.title)).toEqual(['Film 5', 'Film 4']);
    expect(p1?.body.hasMore).toBe(true);
    expect(p1?.body.nextCursor).toBeTypeOf('number');
    expect(p1?.body.stats.totalCount).toBe(5);
    expect(p1?.body.stats.completedCount).toBe(4);
    expect(p1?.body.stats.totalWatchedSec).toBe(9000);
    expect(p1?.body.stats.avgRating).toBe(4.5);

    // Page 2 using keyset cursor -> zero overlap
    const p2 = await callReadApi(sql, `https://reyla.example/api/history?limit=2&cursor=${p1?.body.nextCursor}`);
    expect(p2?.body.items.map((x: any) => x.title)).toEqual(['Film 3', 'Film 2']);
    expect(p2?.body.hasMore).toBe(true);

    // Page 3
    const p3 = await callReadApi(sql, `https://reyla.example/api/history?limit=2&cursor=${p2?.body.nextCursor}`);
    expect(p3?.body.items.map((x: any) => x.title)).toEqual(['Film 1']);
    expect(p3?.body.hasMore).toBe(false);
    expect(p3?.body.nextCursor).toBeNull();

    // activeOnly for Continue Watching shelf
    const activeRes = await callReadApi(sql, 'https://reyla.example/api/history?activeOnly=1&limit=10');
    expect(activeRes?.body.items.length).toBe(1);
    expect(activeRes?.body.items[0].title).toBe('Film 5');

    // Invalid history params
    expect((await callReadApi(sql, 'https://reyla.example/api/history?cursor=nope'))?.status).toBe(400);
    expect((await callReadApi(sql, 'https://reyla.example/api/history?limit=0'))?.status).toBe(400);
  });

  it('3. serves sorted /api/plans with keyset cursor pagination', async () => {
    for (let i = 1; i <= 4; i++) {
      sql.exec(
        'INSERT INTO plans (id, title, starts_at, note, yearly, created_by) VALUES (?, ?, ?, ?, 0, 1)',
        `plan_${i}`,
        `Plan ${i}`,
        1760000000000 + i * 1000,
        'Popcorn'
      );
    }

    const page1 = await callReadApi(sql, 'https://reyla.example/api/plans?limit=2');
    expect(page1?.status).toBe(200);
    expect(page1?.body.items.map((p: any) => p.id)).toEqual(['plan_1', 'plan_2']);
    expect(page1?.body.hasMore).toBe(true);
    expect(page1?.body.totalCount).toBe(4);

    const page2 = await callReadApi(
      sql,
      `https://reyla.example/api/plans?limit=2&cursor=${encodeURIComponent(page1?.body.nextCursor)}`
    );
    expect(page2?.status).toBe(200);
    expect(page2?.body.items.map((p: any) => p.id)).toEqual(['plan_3', 'plan_4']);
    expect(page2?.body.hasMore).toBe(false);

    // Invalid cursor rejected
    expect((await callReadApi(sql, 'https://reyla.example/api/plans?cursor=broken'))?.status).toBe(400);
  });

  it('4. enforces session cookie authentication (401) on /api/library, /api/history, and /api/plans', async () => {
    const { default: worker } = await import('../worker/index');
    const mockEnv = {
      SITE_PASSWORD: 'super-secret-password',
      ROOM: { idFromName: () => 'id', get: () => ({ fetch: async () => new Response('ok') }) } as any,
    };

    for (const endpoint of ['/api/library?scope=meta', '/api/history', '/api/plans']) {
      const resp = await worker.fetch(
        new Request(`https://reyla.example${endpoint}`),
        mockEnv as any,
        {} as any
      );
      expect(resp.status).toBe(401);
    }
  });

  it('5. categorizes Favorites Hub accurately for both Profile 1 and Profile 2 using heart1/heart2', async () => {
    addPlaylistItem(sql, { id: 'fav_p1', playlistId: 'pl_romance', kind: 'url', url: 'https://cdn.example.com/1.mp4', title: 'Only P1' }, 1);
    addPlaylistItem(sql, { id: 'fav_p2', playlistId: 'pl_romance', kind: 'url', url: 'https://cdn.example.com/2.mp4', title: 'Only P2' }, 2);
    addPlaylistItem(sql, { id: 'fav_both', playlistId: 'sr_dark', kind: 'url', url: 'https://cdn.example.com/3.mp4', title: 'Both Liked', season: 1, episode: 1 }, 1);
    addPlaylistItem(sql, { id: 'fav_none', playlistId: 'pl_romance', kind: 'url', url: 'https://cdn.example.com/4.mp4', title: 'Neither' }, 1);

    sql.exec("UPDATE items SET heart1 = 1, heart2 = 0 WHERE id = 'fav_p1'");
    sql.exec("UPDATE items SET heart1 = 0, heart2 = 1 WHERE id = 'fav_p2'");
    sql.exec("UPDATE items SET heart1 = 1, heart2 = 1 WHERE id = 'fav_both'");

    // Profile 1 view
    const p1Mine = await callReadApi(sql, 'https://reyla.example/api/library?scope=favorites&favGroup=mine', 1);
    expect(p1Mine?.body.items.map((x: any) => x.id).sort()).toEqual(['fav_both', 'fav_p1']);
    expect(p1Mine?.body.favoritesCounts).toEqual({ all: 3, mine: 2, partner: 2, both: 1 });

    const p1Partner = await callReadApi(sql, 'https://reyla.example/api/library?scope=favorites&favGroup=partner', 1);
    expect(p1Partner?.body.items.map((x: any) => x.id).sort()).toEqual(['fav_both', 'fav_p2']);

    // Profile 2 view flips mine vs partner cleanly
    const p2Mine = await callReadApi(sql, 'https://reyla.example/api/library?scope=favorites&favGroup=mine', 2);
    expect(p2Mine?.body.items.map((x: any) => x.id).sort()).toEqual(['fav_both', 'fav_p2']);

    const p2Partner = await callReadApi(sql, 'https://reyla.example/api/library?scope=favorites&favGroup=partner', 2);
    expect(p2Partner?.body.items.map((x: any) => x.id).sort()).toEqual(['fav_both', 'fav_p1']);

    const bothRes = await callReadApi(sql, 'https://reyla.example/api/library?scope=favorites&favGroup=both', 2);
    expect(bothRes?.body.items.map((x: any) => x.id)).toEqual(['fav_both']);
    expect(bothRes?.body.items[0].playlistName).toBe('Dark');

    // Pure classifier parity
    expect(classifyFavoriteStatus({ heart1: true, heart2: false }, 1)).toEqual({
      isMine: true,
      isPartner: false,
      isBoth: false,
      isAny: true,
    });
    expect(classifyFavoriteStatus({ heart1: true, heart2: false }, 2)).toEqual({
      isMine: false,
      isPartner: true,
      isBoth: false,
      isAny: true,
    });
  });

  it('6. persists Drag & Drop playlist reordering, item reordering, and moving items between playlists', () => {
    // Reorder playlists
    reorderPlaylists(sql, ['sr_dark', 'pl_romance', 'default-watch-later']);
    const plsAfter = getPlaylistsMeta(sql);
    expect(plsAfter.map((p) => p.id)).toEqual(['sr_dark', 'pl_romance', 'default-watch-later']);

    // Add 3 items to pl_romance
    const i1 = addPlaylistItem(sql, { id: 'i1', playlistId: 'pl_romance', kind: 'url', url: 'https://cdn.example.com/1.mp4', title: 'Movie 1' }, 1);
    const i2 = addPlaylistItem(sql, { id: 'i2', playlistId: 'pl_romance', kind: 'url', url: 'https://cdn.example.com/2.mp4', title: 'Movie 2' }, 1);
    const i3 = addPlaylistItem(sql, { id: 'i3', playlistId: 'pl_romance', kind: 'url', url: 'https://cdn.example.com/3.mp4', title: 'Movie 3' }, 1);

    // Drag Movie 3 between Movie 1 and Movie 2 using getSortKeyMidpoint
    const midKey = getSortKeyMidpoint(i1.sortKey, i2.sortKey);
    const updatedPlId = reorderPlaylistItem(sql, i3.id, midKey);
    expect(updatedPlId).toBe('pl_romance');
    expect(getPlaylistItems(sql, 'pl_romance').map((x) => x.id)).toEqual(['i1', 'i3', 'i2']);

    // Move Movie 3 to default-watch-later
    const moveRes = movePlaylistItem(sql, i3.id, 'default-watch-later');
    expect(moveRes).toEqual({
      ok: true,
      sourcePlaylistId: 'pl_romance',
      targetPlaylistId: 'default-watch-later',
    });
    expect(getPlaylistItems(sql, 'pl_romance').map((x) => x.id)).toEqual(['i1', 'i2']);
    expect(getPlaylistItems(sql, 'default-watch-later').map((x) => x.id)).toEqual(['i3']);

    // Reject moving to non-existent playlist
    const badMove = movePlaylistItem(sql, i1.id, 'does-not-exist');
    expect(badMove.ok).toBe(false);
    expect(badMove.error).toBe('target_playlist_not_found');
  });

  it('7. keeps backup exportRoomData intact while eliminating /api/export calls from App & Library UI modules', () => {
    const exported = exportRoomData(sql);
    expect(exported.version).toBe(5);
    expect(Array.isArray(exported.playlists)).toBe(true);

    const filesToCheck = [
      'src/App.tsx',
      'src/net/librarySync.ts',
      'src/features/library/LibraryScreen.tsx',
      'src/features/library/hooks/useLibrary.ts',
      'src/features/library/hooks/useFavorites.ts',
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.resolve('/app/applet', rel), 'utf8');
      expect(content).not.toMatch(/fetch\s*\(\s*['"`]\/api\/export/);
    }

    // SettingsSheet intentionally retains manual backup download
    const settingsContent = fs.readFileSync(path.resolve('/app/applet', 'src/features/settings/SettingsSheet.tsx'), 'utf8');
    expect(settingsContent).toContain('/api/export');
  });
});
