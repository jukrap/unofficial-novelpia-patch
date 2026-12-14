import { afterEach, expect, it, vi } from 'vitest';
import { captureAnchor, rangeForAnchor } from './anchor';
import type { ReaderRoots } from '../lib/site';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('restores on a nearby paragraph when the site has collapsed the saved one', () => {
  document.body.innerHTML =
    '<div><span class="line" data-line="1" hidden>가</span><span class="line" data-line="2">나</span><span class="line" data-line="3" style="display:none">다</span></div>';
  const body = document.body.firstElementChild as HTMLElement;
  const roots: ReaderRoots = {
    body,
    box: body,
    text: body,
    pageContainer: null,
    mode: 'scroll',
    episodeId: '1',
  };
  for (const blockKey of ['1', '3']) {
    const range = rangeForAnchor(roots, { episodeId: '1', blockKey, textOffset: 0, edge: 'text' });
    expect(range?.toString()).toBe('나');
  }
});

it('does not use a media paragraphs empty next-column fragment as a reading anchor', () => {
  document.body.innerHTML =
    '<div id="view"><div id="body"><span class="line" data-line="1"><img></span><span class="line" data-line="2"><img></span></div></div>';
  const box = document.getElementById('view')!,
    body = document.getElementById('body')!;
  const roots: ReaderRoots = {
    box,
    body,
    text: body,
    pageContainer: box,
    mode: 'page',
    episodeId: '1',
  };
  const rect = (x: number, y: number, width: number, height: number) =>
    new DOMRect(x, y, width, height);
  const list = (...rects: DOMRect[]) => rects as unknown as DOMRectList;
  vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 450, 500));
  const blocks = [...body.children],
    images = [...body.querySelectorAll('img')];
  vi.spyOn(blocks[0]!, 'getClientRects').mockReturnValue(
    list(rect(-590, 90, 450, 290), rect(0, 90, 450, 1))
  );
  vi.spyOn(images[0]!, 'getClientRects').mockReturnValue(list(rect(-590, 90, 204, 290)));
  vi.spyOn(blocks[1]!, 'getClientRects').mockReturnValue(list(rect(0, 91, 450, 290)));
  vi.spyOn(images[1]!, 'getClientRects').mockReturnValue(list(rect(0, 91, 204, 290)));
  expect(captureAnchor(roots)).toMatchObject({ blockKey: '2', edge: 'before' });
  blocks[1]!.remove();
  expect(captureAnchor(roots)).toBeNull();
});

it('restores a media anchor to the media rather than leading invisible text', () => {
  document.body.innerHTML =
    '<div id="body"><span class="line" data-line="3">&nbsp;\u200b<img><br></span></div>';
  const body = document.getElementById('body')!;
  vi.spyOn(body.querySelector('img')!, 'getClientRects').mockReturnValue([
    new DOMRect(2000, 80, 300, 400),
  ] as unknown as DOMRectList);
  const roots: ReaderRoots = {
    box: body,
    body,
    text: body,
    pageContainer: body,
    mode: 'page',
    episodeId: '1',
  };
  const range = rangeForAnchor(roots, {
    episodeId: '1',
    blockKey: '3',
    textOffset: 0,
    edge: 'before',
  })!;
  expect(range.cloneContents().querySelector('img')).not.toBeNull();
  expect(range.cloneContents().textContent).toBe('');
});

it('falls back to the paragraph when an existing image anchor is now hidden', () => {
  document.body.innerHTML =
    '<div id="body"><span class="line" data-line="3">&nbsp;\u200b<img style="display:none"></span></div>';
  const body = document.getElementById('body')!;
  const roots: ReaderRoots = {
    box: body,
    body,
    text: body,
    pageContainer: body,
    mode: 'page',
    episodeId: '1',
  };
  const range = rangeForAnchor(roots, {
    episodeId: '1',
    blockKey: '3',
    textOffset: 0,
    edge: 'before',
  })!;
  expect(range.startContainer.nodeType).toBe(Node.TEXT_NODE);
  expect(range.toString()).toBe('\u00a0');
});
