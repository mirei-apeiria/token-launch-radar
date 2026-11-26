// Launch Radar dashboard. Reads window.RADAR (written beside dashboard/ by
// main.ts from the same board that board.json carries) and renders: the
// ranked board with search, segment, category and chain filters and sortable
// columns; a detail drawer per protocol with the full valuation breakdown
// and its farm plan; and the live-token comp table the multiples come from.
// No network: every byte it shows arrived in data.js.
//
// Deep links double as the screenshot states: #p=<slug> opens that
// protocol's detail, #seg=watchlist / #cat=<category> / #q=<text> preset
// the board's filters.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var PAGE = 50;
  var state = { q: '', seg: 'all', cat: 'all', chain: 'all', sort: 'implied', shown: PAGE, selected: null };

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30.4) + ' mo';
    return Math.max(0, Math.round(days)) + ' days';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // The valuation, recomputed in the page from the row's own snapshot
  // figures and the peer table: the same arithmetic lib/model.ts runs, so
  // the number on screen can be checked against board.json line by line.
  var peerByCat = {};
  DATA.peers.forEach(function (p) { peerByCat[p.category] = p; });
  function impliedOf(row) {
    var m = DATA.model;
    var stat = row.category ? peerByCat[row.category] : null;
    var mult = stat && stat.peers >= m.min_peers_for_category ? stat.blended_multiple
      : Math.min(m.multiple_max, Math.max(m.multiple_min, DATA.global_median_ratio));
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(m.growth_cap, Math.max(m.growth_floor, g));
    var growthMult = 1 + (g / 100) * m.growth_weight;
    var maturityMult = row.age_days === null || row.age_days === undefined
      ? m.unknown_age_mult
      : m.maturity_floor + (Math.min(row.age_days, m.maturity_days) / m.maturity_days) * m.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * mult * growthMult * maturityMult));
  }

  var bySlug = {};
  DATA.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var maxImplied = DATA.rows.length ? DATA.rows[0].implied_value_usd : 1;
  var totalImplied = DATA.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
  var momentum = DATA.rows.filter(function (r) { return r.signal === 'Momentum'; }).length;

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.seg === 'watchlist' && !r.watchlist) return false;
      if (state.seg === 'early' && r.watchlist) return false;
      if (state.seg === 'momentum' && r.signal !== 'Momentum') return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = {
      implied: function (r) { return r.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d === null ? -1e9 : r.change_7d; },
      age: function (r) { return r.age_days === null ? -1 : r.age_days; },
      confidence: function (r) { return r.confidence; },
    }[state.sort];
    rows.sort(function (a, b) { return key(b) - key(a) || a.rank - b.rank; });
    return rows;
  }

  function rowHtml(r) {
    var pct = r.change_7d === null ? '<span class="conf">n/a</span>'
      : '<span class="' + (r.change_7d >= 0 ? 'pos' : 'neg') + '">' + fmtPct(r.change_7d) + '</span>';
    return '<tr data-slug="' + esc(r.slug) + '"' + (state.selected === r.slug ? ' class="sel"' : '') + '>' +
      '<td class="rank mono">' + r.rank + '</td>' +
      '<td class="name"><b>' + esc(r.name) + '</b>' +
      '<span class="flag ' + (r.watchlist ? 'watch' : 'early') + '">' + (r.watchlist ? 'WATCHLIST' : 'EARLY') + '</span>' +
      '<span class="sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.slice(0, 3).join(', ') || 'no chain listed') + '</span></td>' +
      '<td class="num mono">' + fmtUsd(r.tvl_usd) + '</td>' +
      '<td class="num mono">' + pct + '</td>' +
      '<td class="num mono hide-s">' + fmtAge(r.age_days) + '</td>' +
      '<td class="num"><b class="mono">' + fmtUsd(r.implied_value_usd) + '</b>' +
      '<span class="bar"><i style="width:' + Math.max(2, Math.round(100 * r.implied_value_usd / maxImplied)) + '%"></i></span></td>' +
      '<td class="hide-s"><span class="pill ' + esc(r.signal) + '">' + esc(r.signal) + '</span></td>' +
      '<td class="num conf mono hide-s">' + r.confidence + '/100</td></tr>';
  }

  function render() {
    var rows = filtered();
    var visible = rows.slice(0, state.shown);
    var catOpts = '<option value="all">All categories</option>' + DATA.categories.map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var chainOpts = '<option value="all">All chains</option>' + DATA.chains.map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var segBtn = function (id, label) {
      return '<button data-seg="' + id + '"' + (state.seg === id ? ' class="on"' : '') + '>' + label + '</button>';
    };
    var sortOpts = [['implied', 'Implied value'], ['tvl', 'TVL'], ['growth', '7d growth'], ['age', 'Age'], ['confidence', 'Confidence']]
      .map(function (o) { return '<option value="' + o[0] + '"' + (state.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('');

    app.innerHTML =
      '<div class="hero"><div class="brand"><div class="ring"><span class="sweep"></span></div><div>' +
      '<h1>Launch <span class="thin">Radar</span></h1>' +
      '<p class="tagline">Protocols that record no token yet, ranked by what their launch would be worth if the market paid them the multiple it already pays their live peers.</p></div></div>' +
      '<div class="stats">' +
      '<div class="stat"><b class="mono">' + DATA.board_size + '</b><span>protocols ranked</span></div>' +
      '<div class="stat"><b class="mono">' + DATA.watchlist_size + '</b><span>watchlist covered</span></div>' +
      '<div class="stat"><b class="mono">' + fmtUsd(totalImplied) + '</b><span>combined implied</span></div>' +
      '<div class="stat"><b class="mono">' + momentum + '</b><span>in momentum</span></div>' +
      '</div></div>' +

      '<div class="method">' +
      '<div class="step-card"><b>1 · Find the peers</b><p>Every protocol in the snapshot that already trades gives a market-cap / TVL ratio. Global median: <span class="mono">' + DATA.global_median_ratio.toFixed(3) + 'x</span> across ' + DATA.peer_evidence_count + ' live comps with both figures.</p></div>' +
      '<div class="step-card"><b>2 · Blend by category</b><p>With 3+ live peers, a category median is shrunk toward the global median and clamped to <span class="mono">0.03x–2.50x</span>. With fewer, the global median prices the row: one stray comp is not evidence.</p></div>' +
      '<div class="step-card"><b>3 · Adjust the row</b><p>Momentum from 7-day TVL change (clamped ±30%, weight 0.6) and maturity from tracked age: longer with no token recorded, closer to full weight.</p></div>' +
      '<div class="step-card"><b>4 · Rank and farm</b><p>Implied = TVL × multiple × momentum × maturity. Every row carries a five-step farm plan with its cost and time. Model <span class="mono">' + esc(DATA.model_version) + '</span>.</p></div>' +
      '</div>' +

      '<div class="controls">' +
      '<input type="search" id="q" placeholder="Search name, category, slug…" value="' + esc(state.q) + '">' +
      '<div class="seg">' + segBtn('all', 'All') + segBtn('watchlist', 'Watchlist') + segBtn('early', 'Early radar') + segBtn('momentum', 'Momentum') + '</div>' +
      '<select id="cat">' + catOpts + '</select>' +
      '<select id="chain">' + chainOpts + '</select>' +
      '<select id="sort">' + sortOpts + '</select>' +
      '<span class="count">' + rows.length + ' of ' + DATA.board_size + ' shown</span>' +
      '</div>' +

      '<table><thead><tr><th>#</th><th>Protocol</th><th class="num sortable" data-sort="tvl">TVL</th>' +
      '<th class="num sortable" data-sort="growth">7d</th><th class="num sortable hide-s" data-sort="age">Age</th>' +
      '<th class="num sortable" data-sort="implied">Implied value</th><th class="hide-s">Signal</th>' +
      '<th class="num sortable hide-s" data-sort="confidence">Conf.</th></tr></thead><tbody>' +
      (visible.length ? visible.map(rowHtml).join('') : '<tr><td colspan="8">No protocol matches this filter. Clear the search or pick another segment.</td></tr>') +
      '</tbody></table>' +
      (rows.length > state.shown ? '<button class="more" id="more">Show more (' + (rows.length - state.shown) + ' left)</button>' : '') +

      '<h2 class="section">The comp set: protocols that already trade</h2>' +
      '<p class="section-sub">Top ' + DATA.live_size + ' by market cap, of ' + DATA.peer_evidence_count + ' live comps used for the multiples. These are not ranked and never mixed into the board; their market caps are the evidence every implied value above is built from.</p>' +
      '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap / TVL</th></tr></thead><tbody>' +
      DATA.live.map(function (r) {
        return '<tr><td class="name"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.chains.slice(0, 2).join(', ')) + '</span></td>' +
          '<td>' + esc(r.category || 'Uncategorised') + '</td><td class="num mono">' + fmtUsd(r.tvl_usd) + '</td>' +
          '<td class="num mono">' + fmtUsd(r.mcap_usd) + '</td><td class="num mono">' + (r.ratio === null ? 'n/a' : r.ratio.toFixed(3) + 'x') + '</td></tr>';
      }).join('') +
      '</tbody></table>' +

      '<footer><p>Source: ' + esc(DATA.source) + ' · Snapshot as of ' + esc(DATA.as_of) + ' · Watchlist floor ' + fmtUsd(DATA.floor_usd) + ' · ' + DATA.total_pre_token + ' protocols in the snapshot record no token; this board ranks the ' + DATA.board_size + ' largest rankable ones and covers all ' + DATA.watchlist_size + ' watchlist protocols.</p>' +
      '<p>Implied value is this radar\u2019s own claim, not a prediction that a token will launch or a price it will trade at. A protocol here records no token on DefiLlama; that is not proof it has none. Farm plans are starting points: verify every step in the protocol\u2019s own app before committing funds.</p></footer>';

    wire();
    if (state.selected && bySlug[state.selected]) openDrawer(state.selected, true);
    app.setAttribute('aria-busy', 'false');
  }

  function factor(label, value, frac, detail) {
    return '<div class="factor"><div class="row"><span>' + esc(label) + '</span><b class="mono">' + esc(value) + '</b></div>' +
      '<div class="track"><i style="width:' + Math.round(100 * Math.min(1, Math.max(0, frac))) + '%"></i></div>' +
      '<div class="note">' + esc(detail) + '</div></div>';
  }

  function openDrawer(slug, keep) {
    var r = bySlug[slug];
    if (!r) return;
    state.selected = slug;
    var old = document.querySelector('.drawer');
    if (old) old.remove();
    var stat = r.category ? peerByCat[r.category] : null;
    var check = impliedOf(r);
    var d = document.createElement('aside');
    d.className = 'drawer';
    d.innerHTML =
      '<button class="close" id="dclose" aria-label="Close">×</button>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="meta">' + esc(r.category || 'Uncategorised') + ' · Rank #' + r.rank + ' of ' + DATA.board_size +
      ' · ' + (r.watchlist ? 'On the snapshot watchlist' : 'Early radar: below the watchlist floor') + '</p>' +
      '<div class="kv">' +
      '<div><span>Implied value</span><b class="mono">' + fmtUsd(r.implied_value_usd) + '</b></div>' +
      '<div><span>TVL</span><b class="mono">' + fmtUsd(r.tvl_usd) + '</b></div>' +
      '<div><span>7d TVL change</span><b class="mono">' + fmtPct(r.change_7d) + '</b></div>' +
      '<div><span>Tracked for</span><b>' + fmtAge(r.age_days) + '</b></div>' +
      '<div><span>Chains</span><b>' + esc(r.chains.length ? r.chains.slice(0, 5).join(', ') + (r.chains.length > 5 ? ' +' + (r.chains.length - 5) + ' more' : '') : 'n/a') + '</b></div>' +
      '<div><span>Confidence</span><b class="mono">' + r.confidence + '/100 · ' + esc(r.signal) + '</b></div>' +
      '</div>' +
      '<h3>How this value is built</h3>' +
      factor('Peer multiple', r.peer_multiple.toFixed(3) + 'x', r.peer_multiple / 2.5,
        stat && stat.peers >= DATA.model.min_peers_for_category
          ? stat.peers + ' live ' + r.category + ' peers, median ' + stat.median_ratio.toFixed(3) + 'x, blended toward the global median'
          : 'Only ' + (stat ? stat.peers : 0) + ' live peer(s) in its category: too few to price a category, so the global median multiple is used') +
      factor('Momentum', 'x' + r.growth_multiplier.toFixed(3), (r.growth_multiplier - 0.82) / 0.36,
        'From the 7-day TVL change of ' + fmtPct(r.change_7d) + ', clamped to ±30% at weight 0.6') +
      factor('Maturity', 'x' + r.maturity_multiplier.toFixed(3), (r.maturity_multiplier - 0.75) / 0.35,
        r.age_days === null ? 'DefiLlama lists no start date: the neutral unknown-age factor 0.925 applies'
             : 'Tracked ' + r.age_days + ' days with no token recorded; full weight at 3 years') +
      '<p class="formula">Implied = <span class="mono">' + fmtUsd(r.tvl_usd) + ' × ' + r.peer_multiple.toFixed(3) +
      ' × ' + r.growth_multiplier.toFixed(3) + ' × ' + r.maturity_multiplier.toFixed(3) + '</span> = <span class="mono">' + fmtUsd(r.implied_value_usd) + '</span></p>' +
      '<p class="note">This page recomputes the same formula from the row\u2019s figures: ' + fmtUsd(check) +
      (check === r.implied_value_usd ? ' — identical to board.json.' : ' — differs from board.json, which is authoritative.') + '</p>' +
      '<h3>Farm plan: five steps</h3>' +
      '<ol class="farm">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p class="note">First listed by DefiLlama: ' + esc(r.listed_at || 'not recorded') + '. Slug: ' + esc(r.slug) + '. Token status: records no token in this snapshot.</p>';
    document.body.appendChild(d);
    document.getElementById('dclose').addEventListener('click', function () {
      state.selected = null;
      d.remove();
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      render();
    });
    if (!keep) history.replaceState(null, '', '#p=' + encodeURIComponent(slug));
  }

  function wire() {
    var q = document.getElementById('q');
    q.addEventListener('input', function () { state.q = q.value; state.shown = PAGE; refreshTableOnly(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; state.shown = PAGE; render(); });
    document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; state.shown = PAGE; render(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; state.shown = PAGE; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (b) {
      b.addEventListener('click', function () { state.seg = b.getAttribute('data-seg'); state.shown = PAGE; render(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('th.sortable'), function (th) {
      th.addEventListener('click', function () { state.sort = th.getAttribute('data-sort'); state.shown = PAGE; render(); });
    });
    var more = document.getElementById('more');
    if (more) more.addEventListener('click', function () { state.shown += PAGE; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('tbody tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () {
        // Mark the row selected and re-render, so the highlight and the drawer agree.
        state.selected = tr.getAttribute('data-slug');
        history.replaceState(null, '', '#p=' + encodeURIComponent(state.selected));
        render();
      });
    });
  }

  // Typing in search re-renders the board, then puts focus and cursor back in the search box.
  function refreshTableOnly() {
    render();
    var q = document.getElementById('q');
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
  }

  // Deep links: #p=<slug> detail, #seg=, #cat=, #chain=, #q=, #sort= presets.
  function applyHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return;
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      var k = decodeURIComponent(kv[0] || '');
      var v = decodeURIComponent(kv.slice(1).join('=') || '');
      if (k === 'p' && bySlug[v]) state.selected = v;
      if (k === 'seg' && ['all', 'watchlist', 'early', 'momentum'].indexOf(v) >= 0) state.seg = v;
      if (k === 'cat' && DATA.categories.indexOf(v) >= 0) state.cat = v;
      if (k === 'chain' && DATA.chains.indexOf(v) >= 0) state.chain = v;
      if (k === 'q') state.q = v;
      if (k === 'sort' && ['implied', 'tvl', 'growth', 'age', 'confidence'].indexOf(v) >= 0) state.sort = v;
    });
  }

  applyHash();
  render();
})();
