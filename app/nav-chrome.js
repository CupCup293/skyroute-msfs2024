(function (root) {
  'use strict';
  const maxZoom = 2880;
  function mount(el) {
    const markup = root.SkyRouteNavChrome;
    if (!markup) return;
    const find = (selector) => el.querySelector(selector);
    const fragment = (html) => {
      const t = document.createElement('template');
      t.innerHTML = html;
      return t.content.firstElementChild;
    };

    // Preserve the planner's existing control selectors, labels and initial
    // state, and replace the elements before planner event binding.
    for (const [action, html] of Object.entries(markup.buttons)) {
      const before = find('[data-act="' + action + '"]');
      if (!before) continue;
      const after = fragment(html);
      for (const a of before.attributes) {
        if (a.name.startsWith('aria-') && a.name !== 'aria-label' ||
            a.name === 'disabled' || a.name === 'hidden') after.setAttribute(a.name, a.value);
      }
      after.classList.add(...before.classList);
      before.replaceWith(after);
    }

    const header = find('.sky-header');
    const actions = find('.sky-header-actions');
    const route = fragment(markup.groups.route);
    const map = fragment(markup.groups.map);
    const workspace = fragment(markup.groups.workspace);
    const zoom = fragment(markup.groups.zoom);
    route.append(find('[data-act=undo-route]'), find('[data-act=redo-route]'));
    find('.sky-header-history').replaceWith(route);
    map.append(find('[data-act=ruler]'), find('[data-act=inspect-map]'), find('[data-act=map-menu]'),
      find('[data-map-layers]'));
    route.after(map);
    workspace.append(find('[data-act=dock-toggle]'), find('[data-act=appearance]'));
    map.after(workspace);
    for (const key of ['plus', 'minus', 'map-fit']) zoom.append(find('[data-act=' + key + ']'));
    zoom.classList.add('nav-map-zoom');
    find('.sky-map-coords').replaceWith(zoom);

    // Keep connection state away from axis/zoom controls; its details still
    // use the existing origin-safe simulator diagnostics and click action.
    const connection = find('[data-sim-link]');
    connection.classList.add('nav-sim');
    header.append(connection);
    const file = find('[data-file-menu]');
    actions.prepend(file);
    const dock = find('.sky-panel');
    const heading = document.createElement('h2');
    heading.className = 'nav-dock-title';
    const dockIcon = find('[data-act=map-menu] svg');
    if (dockIcon) heading.append(dockIcon.cloneNode(true));
    heading.append('Аэродромы');
    dock.prepend(heading);
    const fit = find('[data-act=fit]');
    fit.hidden = true; // One fit control remains on the map in every size.
    el.dataset.navChrome = 'true';
  }
  root.SkyNavChrome = { mount, maxZoom };
})(globalThis);
