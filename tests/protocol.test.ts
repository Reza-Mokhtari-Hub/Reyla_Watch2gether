import { describe, it, expect } from 'vitest';
import { isClientMessage } from '../shared/protocol';

describe('protocol validators', () => {
  it('validates client messages correctly', () => {
    expect(isClientMessage({ t: 'hello', v: 1, cid: 'c_123' })).toBe(true);
    expect(isClientMessage({ t: 'time.ping', c: 123456 })).toBe(true);
    expect(isClientMessage({ t: 'cmd.play', pos: 10.5 })).toBe(true);
    expect(isClientMessage({ t: 'cmd.pause' })).toBe(true);
    expect(isClientMessage({ t: 'cmd.seek', pos: 30 })).toBe(true);
    expect(isClientMessage({ t: 'chat.send', cid: 'm_1', text: 'سلام!' })).toBe(true);
    expect(isClientMessage({ t: 'react', emoji: '❤️' })).toBe(true);
    expect(isClientMessage({ t: 'hist.rate', histId: 1, rating: 5 })).toBe(true);
    expect(isClientMessage({ t: 'hist.note', histId: 1, note: 'عالی بود کنار هم!' })).toBe(true);
    expect(isClientMessage({ t: 'rtc.signal', kind: 'ready', data: { ts: 123 } })).toBe(true);
    expect(isClientMessage({ t: 'rtc.signal', kind: 'streams', data: { mic: true, cam: false, screen: false } })).toBe(true);
    expect(isClientMessage({ t: 'lib.createPlaylist', listId: 'sr_1', name: 'Breaking Bad', emoji: '📺', kind: 'series' })).toBe(true);
    expect(
      isClientMessage({
        t: 'lib.bulkAddItems',
        listId: 'sr_1',
        items: [{ id: 'ep_1', playlistId: 'sr_1', kind: 'url', url: 'https://cdn.example.com/1.mp4', title: 'S01E01', season: 1, episode: 1 }],
      })
    ).toBe(true);

    expect(isClientMessage({ t: 'cmd.playNext' })).toBe(true);
    expect(isClientMessage({ t: 'lib.updateItem', itemId: 'it_1', title: 'Updated Title', note: 'note' })).toBe(true);
    expect(isClientMessage({ t: 'lib.reorderPlaylists', ids: ['pl_1', 'pl_2'] })).toBe(true);
    expect(isClientMessage({ t: 'lib.saveResume', itemId: 'it_1', pos: 42.5 })).toBe(true);

    // Rejects invalid messages
    expect(isClientMessage(null)).toBe(false);
    expect(isClientMessage('not an object')).toBe(false);
    expect(isClientMessage({ t: 'unknown_type' })).toBe(false);
    expect(isClientMessage({ t: 'cmd.seek' })).toBe(false); // missing pos
    expect(isClientMessage({ t: 'chat.send', text: '' })).toBe(false); // empty text
    expect(isClientMessage({ t: 'chat.send', cid: 'm_1', text: 'a'.repeat(600) })).toBe(false); // oversize
    expect(isClientMessage({ t: 'hist.note', histId: 'bad', note: 'abc' })).toBe(false);
    expect(isClientMessage({ t: 'hist.note', histId: 1 })).toBe(false);
    expect(isClientMessage({ t: 'rtc.signal', kind: 'invalid', data: {} })).toBe(false);
    expect(isClientMessage({ t: 'rtc.signal', kind: 'offer' })).toBe(false);
    expect(isClientMessage({ t: 'lib.bulkAddItems', listId: 'sr_1', items: [] })).toBe(false);
    expect(isClientMessage({ t: 'lib.updateItem', itemId: 'it_1', title: '' })).toBe(false);
    expect(isClientMessage({ t: 'lib.saveResume', itemId: 'it_1' })).toBe(false);
  });
});

