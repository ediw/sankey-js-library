/*
 * SankeyChart – dependency-free SVG diagrams for directed transfer counts.
 * Load this file as a classic script. See README.md for the data contract.
 */
(function (global) {
  'use strict';

  // Choose columns once, independently of the current traffic. A DFS removes
  // only back edges from the working graph; all real links stay in the diagram.
  function assignColumns(nodes, links) {
    const outgoing = nodes.map(() => []);
    const incoming = nodes.map(() => []);
    for (const edge of links) {
      outgoing[edge.from].push(edge);
      incoming[edge.to].push(edge);
    }
    const seen = new Uint8Array(nodes.length);
    const visit = start => {
      if (seen[start]) return;
      const stack = [{ vertex: start, next: 0 }];
      seen[start] = 1;
      while (stack.length) {
        const frame = stack[stack.length - 1];
        const edge = outgoing[frame.vertex][frame.next++];
        if (!edge) {
          seen[frame.vertex] = 2;
          stack.pop();
        } else if (seen[edge.to] === 1) {
          edge.backInDFS = true;
        } else if (!seen[edge.to]) {
          seen[edge.to] = 1;
          stack.push({ vertex: edge.to, next: 0 });
        }
      }
    };
    nodes.forEach((_, i) => { if (!incoming[i].length) visit(i); });
    nodes.forEach((_, i) => visit(i));

    const ranks = nodes.map(node => node.rank ?? 0);
    const pending = incoming.map(row => row.filter(edge => !edge.backInDFS).length);
    const queue = [];
    pending.forEach((degree, i) => { if (degree === 0) queue.push(i); });
    for (let index = 0; index < queue.length; index++) {
      const vertex = queue[index];
      for (const edge of outgoing[vertex]) {
        if (edge.backInDFS) continue;
        if (nodes[edge.to].rank == null) {
          ranks[edge.to] = Math.max(ranks[edge.to], ranks[vertex] + 1);
        }
        if (--pending[edge.to] === 0) queue.push(edge.to);
      }
    }

    const grouped = new Map();
    const isolates = [];
    nodes.forEach((node, index) => {
      if (!outgoing[index].length && !incoming[index].length && node.rank == null) {
        isolates.push(index);
      } else {
        if (!grouped.has(ranks[index])) grouped.set(ranks[index], []);
        grouped.get(ranks[index]).push(index);
      }
    });
    const columns = Array.from(grouped.keys()).sort((a, b) => a - b).map(rank => grouped.get(rank));
    if (!columns.length) {
      const n = Math.max(1, Math.ceil(Math.sqrt(isolates.length)));
      for (let i = 0; i < n; i++) columns.push([]);
    }
    for (const index of isolates) {
      let least = columns[0];
      for (const column of columns) if (column.length < least.length) least = column;
      least.push(index);
    }

    // Barycentric sweeps reduce crossings while keeping tied orders deterministic.
    const row = new Float64Array(nodes.length);
    const col = new Int32Array(nodes.length);
    const updateRows = (column, c) => column.forEach((vertex, i) => {
      col[vertex] = c;
      row[vertex] = (i + 0.5) / column.length;
    });
    columns.forEach(updateRows);
    const sweep = (fromLeft) => {
      for (let k = 0; k < columns.length; k++) {
        const c = fromLeft ? k : columns.length - 1 - k;
        const column = columns[c];
        const scores = new Map();
        for (const vertex of column) {
          let sum = 0, count = 0;
          for (const edge of (fromLeft ? incoming[vertex] : outgoing[vertex])) {
            const neighbor = fromLeft ? edge.from : edge.to;
            if (fromLeft ? col[neighbor] < c : col[neighbor] > c) {
              sum += row[neighbor];
              count++;
            }
          }
          scores.set(vertex, count ? sum / count : row[vertex]);
        }
        column.sort((a, b) => scores.get(a) - scores.get(b) || row[a] - row[b]);
        updateRows(column, c);
      }
    };
    sweep(true);
    sweep(false);
    return columns;
  }

  function prepareLayout(nodes, links, options = {}) {
    const nodeWidth = 16, marginX = 88, topRoom = 94, bottomRoom = 64;
    const maxBand = 38, laneStep = 48, portGap = 1.2, zeroGuide = 1;
    const indexById = new Map(nodes.map((node, index) => [node.id, index]));
    const edges = links.map((link, index) => ({
      index, from: indexById.get(link.source), to: indexById.get(link.target)
    }));
    const columns = assignColumns(nodes, edges);
    const maxDegree = new Int32Array(nodes.length);
    const inDegree = new Int32Array(nodes.length);
    for (const edge of edges) {
      maxDegree[edge.from]++;
      inDegree[edge.to]++;
    }
    let busiest = 0;
    for (let i = 0; i < nodes.length; i++) busiest = Math.max(busiest, maxDegree[i], inDegree[i]);
    const rowSpacing = Math.max(118, maxBand + busiest * (portGap + zeroGuide) + 70);
    const maxRows = columns.reduce((max, column) => Math.max(max, column.length), 1);
    const nominalWidth = Math.max(options.width ?? 960, 2 * marginX + (columns.length - 1) * 154);
    const nominalHeight = Math.max(options.height ?? 420, topRoom + bottomRoom + (maxRows - 1) * rowSpacing);
    const positions = nodes.map(node => ({ ...node }));
    columns.forEach((column, c) => {
      const x = columns.length === 1 ? nominalWidth / 2 :
        marginX + c * (nominalWidth - 2 * marginX) / (columns.length - 1);
      const centerY = (nominalHeight + topRoom - bottomRoom) / 2;
      column.forEach((i, rowIndex) => {
        if (nodes[i].x != null && nodes[i].y != null) return;
        positions[i].x = x;
        positions[i].y = centerY + (rowIndex - (column.length - 1) / 2) * rowSpacing;
      });
    });

    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const p of positions) {
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    }
    if (!positions.length) {
      minY = maxY = nominalHeight / 2;
      minX = maxX = nominalWidth / 2;
    }
    const laneRanges = { top: [], bottom: [] };
    // A shortcut crossing an intervening bar would falsely appear connected to
    // that node. Give it an outer lane too, while preserving its forward direction.
    const around = edges.filter(edge => {
      const a = positions[edge.from], b = positions[edge.to];
      const dx = b.x - a.x;
      edge.feedback = dx <= 0;
      if (dx <= nodeWidth) return true;
      if (dx < 130) return false;
      return positions.some((p, i) => {
        if (i === edge.from || i === edge.to || p.x <= a.x + 35 || p.x >= b.x - 35) return false;
        // Invert the monotone cubic's x coordinate by bisection. Its controls
        // are at the horizontal midpoint and use the two endpoint ordinates.
        let lo = 0, hi = 1;
        const x = (p.x - a.x - nodeWidth / 2) / (dx - nodeWidth);
        for (let j = 0; j < 12; j++) {
          const t = (lo + hi) / 2;
          if (t * (1.5 - 1.5 * t + t * t) < x) lo = t;
          else hi = t;
        }
        const t = (lo + hi) / 2;
        const y = a.y + (b.y-a.y) * t * t * (3-2*t);
        return Math.abs(p.y - y) < 47;
      });
    });
    // Short returns are placed nearer the graph. Non-overlapping intervals may
    // reuse the same horizontal lane. The score favors the nearest free lane.
    const returnSpan = e => Math.abs(positions[e.to].x - positions[e.from].x);
    around.sort((a, b) => returnSpan(a) - returnSpan(b) || a.index - b.index);
    const turnUses = new Map();
    function turnOffset(x, direction) {
      const key = x + '/' + direction;
      const index = turnUses.get(key) || 0;
      turnUses.set(key, index + 1);
      return 34 + 22 * (1 - 1 / (index + 1));
    }
    for (const edge of around) {
      const a = positions[edge.from], b = positions[edge.to];
      edge.right = a.x + nodeWidth / 2 + turnOffset(a.x, 'right');
      edge.left = b.x - nodeWidth / 2 - turnOffset(b.x, 'left');
      edge.laneDirection = edge.left > edge.right ? 1 : -1;
      const interval = [Math.min(a.x, b.x, edge.left, edge.right) - maxBand/2,
        Math.max(a.x, b.x, edge.left, edge.right) + maxBand/2];
      const laneFor = side => {
        const lanes = laneRanges[side];
        let i = 0;
        while (i < lanes.length && lanes[i].some(r => interval[0] <= r[1] && interval[1] >= r[0])) i++;
        return i;
      };
      const t = laneFor('top'), btm = laneFor('bottom');
      const distanceTop = (a.y + b.y) / 2 - minY;
      const distanceBottom = maxY - (a.y + b.y) / 2;
      const topCost = distanceTop + t * laneStep * 2;
      const bottomCost = distanceBottom + btm * laneStep * 2;
      edge.side = topCost <= bottomCost ? 'top' : 'bottom';
      const lane = edge.side === 'top' ? t : btm;
      const lanes = laneRanges[edge.side];
      if (!lanes[lane]) lanes[lane] = [];
      lanes[lane].push(interval);
      edge.lane = lane;
    }

    const maxNodeSpan = maxBand + busiest * (portGap + zeroGuide);
    const topLaneY = minY - maxNodeSpan / 2 - 58;
    const bottomLaneY = maxY + maxNodeSpan / 2 + 40;
    let upper = Math.min(0, minY - topRoom), lower = Math.max(nominalHeight, maxY + bottomRoom);
    if (laneRanges.top.length) upper = Math.min(upper, topLaneY - (laneRanges.top.length - 1) * laneStep - 25);
    if (laneRanges.bottom.length) lower = Math.max(lower, bottomLaneY + (laneRanges.bottom.length - 1) * laneStep + 25);
    const left = Math.min(0, minX - marginX);
    const width = Math.max(nominalWidth, maxX + marginX) - left;
    const height = lower - upper;
    for (const p of positions) { p.x -= left; p.y -= upper; }
    for (const edge of around) {
      edge.right -= left; edge.left -= left;
      edge.laneY = (edge.side === 'top' ? topLaneY - edge.lane * laneStep :
        bottomLaneY + edge.lane * laneStep) - upper;
    }

    const incoming = nodes.map(() => []), outgoing = nodes.map(() => []);
    for (const edge of edges) { outgoing[edge.from].push(edge); incoming[edge.to].push(edge); }
    function orderPorts(ports, incomingSide) {
      const ordinate = edge => edge.side ? edge.laneY : positions[incomingSide ? edge.from : edge.to].y;
      ports.sort((a, b) => ordinate(a) - ordinate(b) || a.index - b.index);
    }
    incoming.forEach(ports => orderPorts(ports, true));
    outgoing.forEach(ports => orderPorts(ports, false));

    return function updateLayout(currentLinks) {
      const counts = currentLinks.map(link => link.count);
      let maxVolume = 0;
      for (const side of [incoming, outgoing]) {
        for (const ports of side) {
          const total = ports.reduce((sum, e) => sum + counts[e.index], 0);
          maxVolume = Math.max(maxVolume, total);
        }
      }
      const scale = maxVolume > 0 ? Math.min(2.4, maxBand / maxVolume) : 2.4;
      const widths = counts.map(count => count * scale);
      const offsets = ports => ports.reduce((sum, e) => sum + (widths[e.index] || zeroGuide), 0)
        + Math.max(0, ports.length - 1) * portGap;
      function stack(ports, center, output) {
        const span = offsets(ports);
        let y = center - span / 2;
        for (const edge of ports) {
          const w = widths[edge.index] || zeroGuide;
          output[edge.index] = y + w / 2;
          y += w + portGap;
        }
        return span;
      }
      const y1s = new Float64Array(edges.length), y2s = new Float64Array(edges.length);
      const placed = positions.map((node, i) => ({
        ...node, height: Math.max(15, stack(outgoing[i], node.y, y1s) + 2,
          stack(incoming[i], node.y, y2s) + 2)
      }));
      const drawn = edges.map(edge => {
        const x1 = positions[edge.from].x + nodeWidth / 2;
        const x2 = positions[edge.to].x - nodeWidth / 2;
        const y1 = y1s[edge.index], y2 = y2s[edge.index];
        const mid = (x1 + x2) / 2;
        let d, arrowX, arrowY, angle;
        if (edge.side) {
          const { right, left: turnLeft, laneY } = edge;
          const sign = edge.side === 'top' ? -1 : 1;
          const direction = edge.laneDirection;
          const r = Math.min(18, Math.abs(turnLeft - right) / 2);
          d = 'M ' + x1 + ' ' + y1 +
            ' H ' + (right-r) + ' Q ' + right + ' ' + y1 + ' ' + right + ' ' + (y1+sign*r) +
            ' V ' + (laneY-sign*r) + ' Q ' + right + ' ' + laneY + ' ' + (right+direction*r) + ' ' + laneY +
            ' H ' + (turnLeft-direction*r) + ' Q ' + turnLeft + ' ' + laneY + ' ' + turnLeft + ' ' + (laneY-sign*r) +
            ' V ' + (y2+sign*r) + ' Q ' + turnLeft + ' ' + y2 + ' ' + (turnLeft+r) + ' ' + y2 +
            ' H ' + x2;
          arrowX = (right + turnLeft) / 2; arrowY = laneY; angle = direction > 0 ? 0 : 180;
        } else {
          d = 'M ' + x1 + ' ' + y1 + ' C ' + mid + ' ' + y1 + ' ' + mid + ' ' + y2 + ' ' + x2 + ' ' + y2;
          arrowX = mid; arrowY = (y1 + y2) / 2;
          angle = Math.atan2(2 * (y2 - y1), x2 - x1) * 180 / Math.PI;
        }
        return { ...currentLinks[edge.index], d, width: widths[edge.index],
          feedback: edge.feedback, arrowX, arrowY, angle };
      });
      return { width, height, nodeWidth, nodes: placed, edges: drawn };
    };
  }
  function createSankeyView(container, options = {}) {
    const doc = container.ownerDocument;
    const ns = 'http://www.w3.org/2000/svg';
    const palette = ['#176b66', '#4963a7', '#866395', '#aa6727', '#49806b', '#a74c62'];
    const font = 'system-ui, sans-serif';
    const gNodes = new Map();
    const gEdges = new Map();

    function attrs(el, values) {
      for (const [key, value] of Object.entries(values)) {
        const next = String(value);
        if (el.getAttribute(key) !== next) el.setAttribute(key, next);
      }
    }

    function append(parent, tag, values = {}) {
      const child = doc.createElementNS(ns, tag);
      attrs(child, values);
      parent.appendChild(child);
      return child;
    }

    const svg = append(container, 'svg', {
      xmlns: ns, role: 'group', 'aria-label': options.title || 'Diagram Sankeya',
      preserveAspectRatio: 'xMidYMid meet', class: 'sankey-live-svg'
    });
    svg.style.display = 'block';
    svg.style.width = '100%';
    svg.style.height = 'auto';
    const style = append(svg, 'style');
    style.textContent = [
      '.sankey-live-svg .sk-route:focus, .sankey-live-svg .sk-node:focus{outline:none}',
      '.sankey-live-svg .sk-route:focus .sk-hit{stroke:#153a40;stroke-opacity:.15}',
      '.sankey-live-svg .sk-route:hover .sk-band, .sankey-live-svg .sk-route:focus .sk-band{stroke-opacity:1}',
      '.sankey-live-svg .sk-node:hover .sk-bar, .sankey-live-svg .sk-node:focus .sk-bar{stroke:#153a40;stroke-width:2}',
      '.sankey-live-svg .sk-label{paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round}'
    ].join('\n');
    const edgeLayer = append(svg, 'g');
    const nodeLayer = append(svg, 'g');
    const tip = append(svg, 'g', { 'pointer-events': 'none', visibility: 'hidden', 'aria-hidden': 'true' });
    const tipBox = append(tip, 'rect', { rx: 5, height: 30, fill: '#173c3e' });
    const tipText = append(tip, 'text', { x: 10, y: 20, fill: '#fff', 'font-size': 12, 'font-family': font });
    let width = 1000;
    let height = 450;
    let activeTip = null;
    let focusPoint = null;

    function hideTip() {
      activeTip = null;
      focusPoint = null;
      tip.setAttribute('visibility', 'hidden');
    }

    // Limit only the displayed label. Assistive technology always gets the full text.
    function fitText(el, value, maxWidth) {
      const text = String(value);
      el.textContent = text;
      if (text.length < 2 || el.getComputedTextLength() <= maxWidth) return;
      const characters = Array.from(text);
      let lower = 0, upper = characters.length;
      while (lower < upper) {
        const size = Math.ceil((lower + upper) / 2);
        el.textContent = characters.slice(0, size).join('') + '…';
        if (el.getComputedTextLength() <= maxWidth) lower = size;
        else upper = size - 1;
      }
      el.textContent = characters.slice(0, lower).join('') + '…';
    }

    function showTip(mark, point) {
      activeTip = mark;
      focusPoint = point;
      const maxWidth = Math.max(10, width - 30);
      tip.setAttribute('visibility', 'visible');
      fitText(tipText, mark.group.getAttribute('aria-label'), maxWidth);
      const boxW = tipText.getComputedTextLength() + 20;
      const x = Math.max(2, Math.min(width - boxW - 2, point.x - boxW / 2));
      const y = Math.max(2, Math.min(height - 32, point.y > 42 ? point.y - 40 : point.y + 10));
      attrs(tipBox, { width: boxW });
      attrs(tip, { transform: 'translate(' + x + ' ' + y + ')' });
    }

    function bind(mark) {
      function pointerAt(event) {
        const matrix = svg.getScreenCTM();
        if (!matrix) return mark.anchor;
        const point = svg.createSVGPoint();
        point.x = event.clientX;
        point.y = event.clientY;
        return point.matrixTransform(matrix.inverse());
      }
      mark.group.addEventListener('focus', () => showTip(mark, mark.anchor));
      mark.group.addEventListener('pointermove', event => showTip(mark, pointerAt(event)));
      mark.group.addEventListener('click', () => showTip(mark, mark.anchor));
      mark.group.addEventListener('pointerleave', () => {
        if (activeTip !== mark) return;
        if (doc.activeElement === mark.group) showTip(mark, mark.anchor);
        else hideTip();
      });
      mark.group.addEventListener('blur', () => { if (activeTip === mark) hideTip(); });
      mark.group.addEventListener('keydown', event => { if (event.key === 'Escape') hideTip(); });
    }

    function createEdge() {
      const group = append(edgeLayer, 'g', { class: 'sk-route', tabindex: 0, role: 'img' });
      const band = append(group, 'path', {
        class: 'sk-band', fill: 'none', 'stroke-linejoin': 'round', 'pointer-events': 'none'
      });
      const arrow = append(group, 'path', {
        d: 'M -3.5 -3.5 L 1 0 L -3.5 3.5', fill: 'none',
        'stroke-width': 1.7, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'pointer-events': 'none'
      });
      const hit = append(group, 'path', {
        class: 'sk-hit', fill: 'none', stroke: 'transparent', 'pointer-events': 'stroke'
      });
      const mark = { group, band, arrow, hit, anchor: {x:0,y:0} };
      bind(mark);
      return mark;
    }

    function createNode() {
      const group = append(nodeLayer, 'g', { class: 'sk-node', tabindex: 0, role: 'img' });
      const bar = append(group, 'rect', { class: 'sk-bar', rx: 2 });
      const label = append(group, 'text', {
        class: 'sk-label', 'text-anchor': 'middle', 'font-family': font,
        'font-size': 13, 'font-weight': 600, fill: '#173c3e'
      });
      const mark = { group, bar, label, textKey: null, anchor: {x:0,y:0} };
      bind(mark);
      return mark;
    }

    function nodeColor(node) {
      let name = node.color;
      if (!name && options.colors && Object.prototype.hasOwnProperty.call(options.colors, node.role)) {
        name = options.colors[node.role];
      }
      // A domain color is a CSS color, not an SVG paint server URL.
      if (typeof name === 'string' && doc.defaultView.CSS.supports('color', name)) return name;
      let hash = 0;
      for (const ch of String(node.role || '')) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
      return palette[hash % palette.length];
    }

    function removeMissing(cache, liveKeys) {
      for (const [key, mark] of cache) {
        if (liveKeys.has(key)) continue;
        if (activeTip === mark) hideTip();
        mark.group.remove();
        cache.delete(key);
      }
    }

    function render(layout, latestKey) {
      width = layout.width;
      height = layout.height;
      const nodeWidth = layout.nodeWidth || 16;
      attrs(svg, { viewBox: '0 0 ' + width + ' ' + height, width, height });
      const nodeData = new Map(layout.nodes.map(n => [n.id, { node: n, input: 0, output: 0 }]));
      const liveEdges = new Set();
      for (const edge of layout.edges) {
        const key = JSON.stringify([edge.source, edge.target]);
        liveEdges.add(key);
        nodeData.get(edge.source).output += edge.count;
        nodeData.get(edge.target).input += edge.count;
        if (!gEdges.has(key)) gEdges.set(key, createEdge());
        const mark = gEdges.get(key);
        const isLatest = edge.count > 0 && key === latestKey;
        const color = edge.count === 0 ? '#a1aeab' : isLatest ? '#00766d' : edge.feedback ? '#b27e44' : '#638c91';
        const paintWidth = edge.count === 0 ? 1 : edge.width;
        attrs(mark.band, {
          d: edge.d, stroke: color, 'stroke-width': paintWidth,
          'stroke-opacity': isLatest ? 1 : 0.72, 'stroke-dasharray': edge.count ? 'none' : '4 5'
        });
        attrs(mark.hit, { d: edge.d, 'stroke-width': Math.max(12, paintWidth) });
        attrs(mark.arrow, {
          transform: 'translate(' + edge.arrowX + ' ' + edge.arrowY + ') rotate(' + edge.angle + ')',
          stroke: paintWidth >= 12 ? '#fff' : color,
          visibility: edge.count > 0 || edge.feedback ? 'visible' : 'hidden'
        });
        attrs(mark.group, { 'aria-label': edge.source + ' → ' + edge.target + ' · liczba przekazań: ' + edge.count });
        mark.anchor = { x: edge.arrowX, y: edge.arrowY };
      }
      for (const { node, input, output } of nodeData.values()) {
        if (!gNodes.has(node.id)) gNodes.set(node.id, createNode());
        const mark = gNodes.get(node.id);
        attrs(mark.bar, {
          x: node.x - nodeWidth / 2, y: node.y - node.height / 2,
          width: nodeWidth, height: node.height, fill: nodeColor(node)
        });
        const label = node.label || node.id;
        const labelY = node.y - node.height / 2 - 9;
        attrs(mark.label, { x: node.x, y: labelY });
        const available = Math.max(16, Math.min(142, 2 * Math.min(node.x, width - node.x) - 8));
        const textKey = JSON.stringify([label, available]);
        if (textKey !== mark.textKey) {
          fitText(mark.label, label, available);
          mark.textKey = textKey;
        }
        const fullName = label === node.id ? node.id : label + ' (' + node.id + ')';
        attrs(mark.group, { 'aria-label': fullName + ' · wejścia: ' + input + ', wyjścia: ' + output });
        mark.anchor = { x: node.x, y: labelY - 8 };
      }
      removeMissing(gEdges, liveEdges);
      removeMissing(gNodes, nodeData);
      if (activeTip) showTip(activeTip, focusPoint);
    }

    svg.addEventListener('click', event => { if (event.target === svg) hideTip(); });
    return {
      render,
      destroy() {
        hideTip();
        gEdges.clear();
        gNodes.clear();
        svg.remove();
      }
    };
  }

  const routeKey = (source, target) => JSON.stringify([source, target]);

  function record(value, name) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError(name + ' musi być obiektem.');
    }
  }

  function textField(value, name) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new TypeError(name + ' musi być niepustym ciągiem znaków.');
    }
    return value;
  }

  function transferCount(value) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError('Liczba przekazań musi być nieujemną, bezpieczną liczbą całkowitą.');
    }
    return value;
  }

  function normalizeTopology(topology) {
    record(topology, 'Topologia');
    if (!Array.isArray(topology.nodes) || !Array.isArray(topology.links)) {
      throw new TypeError('Topologia wymaga tablic nodes i links.');
    }
    const ids = new Set();
    const nodes = topology.nodes.map(input => {
      record(input, 'Węzeł');
      const id = textField(input.id, 'Identyfikator węzła');
      if (ids.has(id)) throw new Error('Powtórzony identyfikator węzła: ' + id);
      ids.add(id);
      const node = {id, label: input.label ?? id, role: input.role ?? ''};
      if (typeof node.label !== 'string' || typeof node.role !== 'string') {
        throw new TypeError('Pola label i role muszą być tekstem: ' + id);
      }
      if (input.color !== undefined) node.color = textField(input.color, 'Kolor');
      if (input.rank !== undefined) {
        if (!Number.isSafeInteger(input.rank) || input.rank < 0) {
          throw new RangeError('rank musi być nieujemną liczbą całkowitą: ' + id);
        }
        node.rank = input.rank;
      }
      if (input.x !== undefined || input.y !== undefined) {
        if (![input.x, input.y].every(v => Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER)) {
          throw new RangeError('Podaj obie skończone, nieujemne współrzędne x i y: ' + id);
        }
        node.x = input.x;
        node.y = input.y;
      }
      return node;
    });
    const byPair = new Map();
    const byName = new Map();
    let total = 0;
    const links = topology.links.map((input, index) => {
      record(input, 'Połączenie');
      const {source, target} = input;
      if (!ids.has(source) || !ids.has(target)) {
        throw new Error('Brak węzła w definicji połączenia: ' + source + ' → ' + target);
      }
      const key = routeKey(source, target);
      if (byPair.has(key)) throw new Error('Powtórzone połączenie: ' + source + ' → ' + target);
      byPair.set(key, index);
      const name = source + '->' + target;
      byName.set(name, byName.has(name) ? -1 : index);
      const count = transferCount(input.count === undefined ? 0 : input.count);
      total = transferCount(total + count);
      return {source, target, count};
    });
    return {nodes, links, byPair, byName, total};
  }

  function requireRoute(state, source, target) {
    const index = state.byPair.get(routeKey(source, target));
    if (index === undefined) throw new Error('Nieznane połączenie: ' + source + ' → ' + target);
    return index;
  }

  function replaceCounts(state, input) {
    const counts = new Array(state.links.length).fill(0);
    let total = 0;
    const set = (index, value) => {
      const count = transferCount(value);
      total = transferCount(total + count);
      counts[index] = count;
    };
    if (Array.isArray(input)) {
      const seen = new Set();
      for (const item of input) {
        record(item, 'Pozycja migawki');
        const index = requireRoute(state, item.source, item.target);
        if (seen.has(index)) throw new Error('Migawka zawiera powtórzone połączenie.');
        seen.add(index);
        set(index, item.count);
      }
    } else {
      record(input, 'Migawka');
      for (const [name, value] of Object.entries(input)) {
        const index = state.byName.get(name);
        if (index === undefined) throw new Error('Nieznane połączenie: ' + name);
        if (index === -1) throw new Error('Niejednoznaczna nazwa połączenia. Użyj tablicy z polami source i target.');
        set(index, value);
      }
    }
    // Commit only after validating every entry, including the grand total.
    state.links.forEach((link, index) => { link.count = counts[index]; });
    state.total = total;
  }

  class SankeyChart {
    #view;
    #options;
    #state;
    #layout;
    #latest = null;
    #frame = null;
    #host;

    constructor(container, options = {}) {
      if (!container || container.nodeType !== 1 || !container.ownerDocument) {
        throw new TypeError('Pierwszym argumentem musi być element HTML.');
      }
      record(options, 'Opcje');
      const width = options.width ?? 960;
      const height = options.height ?? 440;
      if (![width, height].every(v => Number.isFinite(v) && v > 0 && v <= Number.MAX_SAFE_INTEGER)) {
        throw new RangeError('width i height muszą być dodatnimi, skończonymi liczbami.');
      }
      if (options.colors !== undefined) record(options.colors, 'Paleta colors');
      this.#options = {...options, width, height, colors: {...options.colors}};
      this.#host = container.ownerDocument.defaultView || global;
      this.#view = createSankeyView(container, this.#options);
      this.setTopology({nodes: [], links: []});
    }

    #active() {
      if (!this.#view) throw new Error('Ta instancja wykresu została usunięta.');
    }

    #cancelFrame() {
      if (this.#frame !== null) this.#host.cancelAnimationFrame(this.#frame);
      this.#frame = null;
    }

    #draw() {
      this.#view.render(this.#layout(this.#state.links), this.#latest);
    }

    #schedule() {
      if (this.#frame === null) {
        this.#frame = this.#host.requestAnimationFrame(() => {
          this.#frame = null;
          this.#draw();
        });
      }
    }

    setTopology(topology) {
      this.#active();
      const next = normalizeTopology(topology);
      const layout = prepareLayout(next.nodes, next.links, this.#options);
      this.#cancelFrame();
      this.#state = next;
      this.#layout = layout;
      this.#latest = null;
      this.#draw();
      return this;
    }

    addFlow(source, target, amount = 1) {
      this.#active();
      const state = this.#state;
      const index = requireRoute(state, source, target);
      transferCount(amount);
      if (amount === 0) return this;
      state.total = transferCount(state.total + amount);
      state.links[index].count += amount;
      this.#latest = routeKey(source, target);
      this.#schedule();
      return this;
    }

    setCounts(counts) {
      this.#active();
      replaceCounts(this.#state, counts);
      this.#latest = null;
      this.#schedule();
      return this;
    }

    getCounts() {
      this.#active();
      return this.#state.links.map(link => ({...link}));
    }

    destroy() {
      if (!this.#view) return;
      this.#cancelFrame();
      this.#view.destroy();
      this.#view = this.#layout = this.#state = this.#host = null;
    }
  }

  global.SankeyChart = SankeyChart;
})(window);
