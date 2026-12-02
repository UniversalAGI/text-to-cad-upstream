import { describe, expect, it } from 'vitest';
import { BAR_POSITIONS, barPlace, barPosition, besideEnd, chromeCovers, clearAlong, colourBarCover, fieldDockCover, footCentre, framingInset, panelInset, roomAlong, settleLabels } from './feaChrome.js';

describe('a load\'s label on screen', () => {
  it('sits just past the outer end of its own arrow, running on the way it points', () => {
    // An arrow pushing down: its free end is its tail, above; the label stands over it, centred.
    expect(besideEnd([100, 50], [100, 90], 10, 14)).toEqual({ x: 100, y: 33, align: 'center' });
    // Leaning right or left: beside it, reading away from the arrow.
    expect(besideEnd([100, 50], [80, 50], 10)).toEqual({ x: 110, y: 50, align: 'left' });
    expect(besideEnd([100, 50], [120, 50], 10)).toEqual({ x: 90, y: 50, align: 'right' });
    // Seen end on: to its right.
    expect(besideEnd([100, 50], [100.5, 50], 10)).toEqual({ x: 110, y: 50, align: 'left' });
  });

  it('slides along its own arrow\'s line just past the part when its spot at the tail is over it, never across the model\'s box', () => {
    // The part covers the line up to 37 px past the tail: the label stands just past it, within a few px.
    const clear = (distance: number) => distance >= 37;
    const slid = clearAlong(clear, 400)!;
    expect(slid).toBeGreaterThanOrEqual(37);
    expect(slid).toBeLessThan(37 + 400 / 2 ** 6 + 1e-9);
    // Clear at the tail: it stays there. Over the part all the way to the view's edge: no place on the line.
    expect(clearAlong(() => true, 400)).toBe(0);
    expect(clearAlong(() => false, 400)).toBeNull();
    // The room on the line before the view's edge, a margin in: rightwards from x 100 in a 500 px view.
    expect(roomAlong(100, 50, 1, 0, 500, 300, 8)).toBe(392);
    expect(roomAlong(100, 50, 0, -1, 500, 300, 8)).toBe(42);
  });

  it('moves out from under the panels at the left, and two labels never sit on each other', () => {
    const cover = { left: 8, top: 40, right: 172, bottom: 780 };
    // "0 Pa" at an outlet behind the Study panel: right of it, reading on from there.
    const [outlet] = settleLabels([{ x: 120, y: 335, align: 'left', width: 30 }], cover);
    expect(outlet).toMatchObject({ x: 176, y: 335, align: 'left' });
    // Clear of the panel: where it was.
    expect(settleLabels([{ x: 400, y: 335, align: 'left', width: 30 }], cover)[0]).toMatchObject({ x: 400, y: 335 });
    // "400 N" and "1 g down" drawn on the same spot: the second is nudged clear of the first.
    const [load, weight] = settleLabels([{ x: 715, y: 160, align: 'center', width: 36 }, { x: 720, y: 164, align: 'left', width: 44 }], null);
    expect(load).toMatchObject({ x: 715, y: 160 });
    expect(Math.abs(weight.y - load.y)).toBeGreaterThanOrEqual(14);
  });

  it('moves a label from under the toolbar strip centred at the view\'s top to just below it, and leaves one clear of it', () => {
    const strip = { left: 380, top: 8, right: 620, bottom: 44 };
    const [under] = settleLabels([{ x: 500, y: 30, align: 'left', width: 40 }], [strip], { bounds: { width: 1000, height: 700 } });
    expect(under).toMatchObject({ x: 500, y: 55, align: 'left' });
    const [beside] = settleLabels([{ x: 700, y: 30, align: 'left', width: 40 }], [strip], { bounds: { width: 1000, height: 700 } });
    expect(beside).toMatchObject({ x: 700, y: 30 });
  });

  it('keeps a label inside the view and off the colour bar at its foot', () => {
    const bounds = { width: 1440, height: 864 };
    // "72 N" past the view's foot: drawn whole, against it.
    const [cut] = settleLabels([{ x: 700, y: 862, align: 'center', width: 30 }], null, { bounds });
    expect(cut.y + 7).toBeLessThanOrEqual(864 - 4);
    // An arrow's label over the colour bar: lifted above it.
    const bar = { left: 560, top: 810, right: 880, bottom: 840 };
    const [lifted] = settleLabels([{ x: 700, y: 820, align: 'left', width: 40 }], [null, bar], { bounds });
    expect(lifted.y + 7).toBeLessThanOrEqual(810);
    expect(lifted.x).toBe(700);
  });

  it('reads the strip and the shown panels from the page, each its own box in the view\'s own pixels; nothing while they are put away', () => {
    document.body.innerHTML = `<div data-cad-canvas><div id="host"></div>
      <div data-cad-tool-groups><div id="strip"></div><div data-cad-tool-stack><section id="study" data-tool-panel="tree"></section>
      <section id="clip" data-tool-panel="fixed" hidden></section></div></div></div>`;
    const box = (id: string, left: number, top: number, width: number, height: number) => {
      document.getElementById(id)!.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON() {} });
    };
    box('host', 0, 36, 1440, 864);
    box('strip', 8, 44, 60, 34);
    box('study', 8, 86, 164, 700);
    box('clip', 8, 790, 164, 60);
    const host = document.getElementById('host')!;
    // Each its own box: a label between the strip at the top and the panel at the left is under neither.
    expect(chromeCovers(host)).toEqual([{ left: 8, top: 8, right: 68, bottom: 42 }, { left: 8, top: 50, right: 172, bottom: 750 }]);
    // No colour bar: nothing at the foot.
    expect(colourBarCover(host)).toBeNull();
    expect(framingInset(host)).toEqual({ left: 172, bottom: 0 });
    const bar = document.createElement('div');
    bar.setAttribute('data-colour-bar', 'bottom');
    const card = document.createElement('div');
    card.setAttribute('data-colour-bar-card', '');
    bar.append(card);
    document.getElementById('host')!.append(bar);
    box('host', 0, 36, 1440, 864);
    const place = (left: number, top: number, width: number, height: number) => {
      card.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON() {} });
    };
    place(560, 846, 320, 30);
    expect(colourBarCover(host)).toEqual({ left: 560, top: 810, right: 880, bottom: 840, position: 'bottom' });
    // At the foot: the camera frames above it, with a gap: 864 - 810 + 8.
    expect(framingInset(host)).toEqual({ left: 172, bottom: 62 });
    // On the right, under the view cube: over the view, as the cube is.
    bar.setAttribute('data-colour-bar', 'right');
    place(1350, 200, 74, 320);
    expect(framingInset(host)).toEqual({ left: 172, bottom: 0 });
    // On the left, right of the panels: the camera frames right of it.
    bar.setAttribute('data-colour-bar', 'left');
    place(184, 140, 74, 320);
    expect(framingInset(host)).toEqual({ left: 266, bottom: 0 });
    // A field dock at the foot: the camera frames above it, and above a bar there over it.
    const dock = document.createElement('div');
    dock.setAttribute('data-field-dock', '');
    document.getElementById('host')!.append(dock);
    dock.getBoundingClientRect = () => ({ left: 500, top: 850, right: 940, bottom: 882, width: 440, height: 32, x: 500, y: 850, toJSON() {} });
    expect(fieldDockCover(host)).toEqual({ left: 500, top: 814, right: 940, bottom: 846 });
    expect(framingInset(host)).toEqual({ left: 266, bottom: 58 });
    bar.setAttribute('data-colour-bar', 'bottom');
    place(560, 806, 320, 30);
    expect(framingInset(host)).toEqual({ left: 172, bottom: 102 });
    dock.remove();
    bar.setAttribute('hidden', '');
    expect([colourBarCover(host), framingInset(host)]).toEqual([null, { left: 172, bottom: 0 }]);
    // The camera frames right of the panels: 172px of the view.
    expect(panelInset(host)).toBe(172);
    document.querySelector('[data-cad-tool-stack]')!.setAttribute('hidden', '');
    expect(chromeCovers(host)).toEqual([{ left: 8, top: 8, right: 68, bottom: 42 }]);
    // The strip alone covers only its corner: the camera takes the whole width.
    expect(panelInset(host)).toBe(0);
    expect(chromeCovers(document.createElement('div'))).toEqual([]);
  });
});

describe('the viewer\'s frame round a result', () => {
  it('finds the strip, its panels and Quick Edit in the frame\'s top layer, beside the stage the view is drawn in', () => {
    // As `ViewFrame.jsx` lays them out: the stage (the host's) and, over it, a layer with the tool stack and Quick Edit's row.
    document.body.innerHTML = `<div data-cad-surface><div data-cad-canvas><div id="host"></div></div>
      <div data-view-top-layer><div data-cad-tool-groups><div id="strip"></div><section id="study" data-tool-panel="tree"></section></div>
      <div id="row" data-quick-edit-row></div></div></div>`;
    const box = (id: string, left: number, top: number, width: number, height: number) => {
      document.getElementById(id)!.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON() {} });
    };
    // The stage starts 200px in, past a panel pinned at the view's left; Quick Edit is centred on the whole view.
    box('host', 200, 36, 1000, 700);
    box('strip', 400, 44, 300, 40);
    box('study', 208, 92, 164, 400);
    box('row', 410, 650, 380, 44);
    const host = document.getElementById('host')!;
    expect(panelInset(host)).toBe(172);
    expect(chromeCovers(host)).toHaveLength(2);
    expect(footCentre(host)).toBe(400);
    document.getElementById('row')!.remove();
    expect(footCentre(host)).toBeNull();
  });
});

describe('where the colour bar stands', () => {
  it('is on the right until moved, wherever a saved view names a place it does not offer', () => {
    expect(BAR_POSITIONS).toEqual(['left', 'right', 'top', 'bottom']);
    expect([barPosition(undefined), barPosition('middle'), barPosition('left')]).toEqual(['right', 'right', 'left']);
  });

  it('stands under the view cube, right of the panels, under the strip or over the foot\'s row: over the dock, and a playbar higher in Preview', () => {
    expect(barPlace('right')).toMatchObject({ right: expect.stringContaining('--cad-viewport-corner-right'), top: expect.any(String), maxHeight: expect.any(String) });
    expect(barPlace('left', { leftInset: 172 })).toMatchObject({ left: '184px' });
    expect(barPlace('top')).toMatchObject({ left: '50%', top: '56px' });
    // Flat, centred on Quick Edit's bar where it stands off the view's centre.
    expect(barPlace('bottom', { centre: 400 })).toMatchObject({ left: '400px', transform: 'translateX(-50%)' });
    expect(barPlace('bottom').bottom).toBe('calc(var(--cad-quick-edit-reserve, 1rem))');
    expect(barPlace('bottom', { dock: true, raised: true }).bottom).toBe('calc(var(--cad-quick-edit-reserve, 1rem) + 2.5rem + 3rem)');
    // An upright bar stops above the dock.
    expect(barPlace('right', { dock: true }).maxHeight).toContain('2.5rem');
  });
});
