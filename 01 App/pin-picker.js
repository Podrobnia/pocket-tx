// A separate map keeps the route form and the main map's viewport intact.
(() => {
  'use strict';
  const {t} = window.PocketI18n;
  const icon = window.AtlasIcon;
  const dialog = document.createElement('dialog');
  dialog.id = 'route-pin-dialog';
  dialog.setAttribute('aria-labelledby','route-pin-title');
  const mapNode = document.createElement('div');
  mapNode.id = 'route-pin-map';
  document.body.append(dialog);

  let map, candidate, onDone, describe;
  const find = selector => dialog.querySelector(selector);
  const coords = point => point.lat.toFixed(5)+', '+point.lng.toFixed(5);

  function choose(point, outside=false) {
    candidate=point;
    map.setPin(point);
    find('[data-pin=use]').disabled=!point;
    find('.route-pin-summary strong').textContent=point ? describe(point)
      : outside ? t('Choose a point within the Dobrich map','Изберете точка в картата на Добрич')
      : t('No pin yet','Няма избрана точка');
    find('.route-pin-summary small').textContent=point ? coords(point)
      : t('Tap the map to set the start','Докоснете картата за начална точка');
  }
  function overview() {
    map.fitPoints([[43.552,27.814],[43.582,27.844]]);
  }
  function open(input) {
    if (dialog.open) return;
    onDone=input.onDone;
    describe=input.describe;
    dialog.innerHTML=`<section class="route-pin-shell">
      <header class="planner-header">
        <span class="planner-mark">${icon('pin')}</span>
        <div><h2 id="route-pin-title">${t('Drop a pin','Постави маркер')}</h2>
          <p id="route-pin-help">${t('Tap to place or move the pin. Drag to explore.',
          'Докоснете картата, за да поставите или преместите маркера.')}</p>
          <span class="sr-only" id="route-pin-keys">${t('Use arrow keys to pan and Enter to pin the centre.',
          'Местете картата със стрелките и натиснете Enter за маркер в центъра.')}</span></div>
        <button type="button" class="dialog-close" data-pin="cancel" aria-label="${t('Close','Затвори')}">${icon('close')}</button>
      </header>
      <div class="route-pin-stage">
        <div class="route-pin-controls">
          <button type="button" data-pin="plus" aria-label="${t('Zoom in','Приближи')}">${icon('plus')}</button>
          <button type="button" data-pin="minus" aria-label="${t('Zoom out','Отдалечи')}">−</button>
          <button type="button" data-pin="centre" aria-label="${t('Centre on pin or city','Центрирай върху маркера или града')}">${icon('crosshair')}</button>
        </div>
      </div>
      <footer>
        <div class="route-pin-summary" role="status"><strong></strong><small></small></div>
        <div class="route-pin-actions">
          <button type="button" class="action" data-pin="cancel">${t('Cancel','Отказ')}</button>
          <button type="button" class="action primary" data-pin="use" disabled>${icon('pin')}${t('Use this pin','Избери точката')}</button>
        </div>
      </footer>
    </section>`;
    find('.route-pin-stage').prepend(mapNode);
    dialog.showModal();
    // Only one map is constructed, including its observers and gesture handlers.
    map ??= window.DobrichMap.create(mapNode,{onPick:point=>choose(point,!point)});
    mapNode.setAttribute('aria-describedby','route-pin-help route-pin-keys');
    if (input.point) map.fitPoints([[input.point.lat,input.point.lng]]);
    else overview();
    choose(input.point);
    mapNode.focus({preventScroll:true});
  }
  function clear() {
    if (dialog.open) dialog.close();
    map?.setPin(null);
    candidate=onDone=describe=null;
    dialog.replaceChildren();
  }
  function finish(use) {
    const done=onDone, point=use ? candidate : null;
    clear();
    done?.(point);
  }
  dialog.addEventListener('cancel',event=>{
    event.preventDefault();
    finish(false);
  });
  dialog.addEventListener('click',event=>{
    const action=event.target.closest('button')?.dataset.pin;
    if (action==='cancel' || event.target===dialog) finish(false);
    if (action==='use' && candidate) finish(true);
    if (action==='plus') map.zoomIn();
    if (action==='minus') map.zoomOut();
    if (action==='centre') {
      if (candidate) map.flyTo(candidate.lat,candidate.lng);
      else overview();
    }
  });
  window.PocketPinPicker={open,clear,coords};
})();
