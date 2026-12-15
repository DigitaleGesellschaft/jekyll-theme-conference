/**
 * Map Module - Handles Leaflet map initialization
 *
 * Leaflet (script and styles) loads only with the map, e.g.
 * <div id="map" data-map-css="…/map.bundle.css?v=…"> with a <template
 * data-map-icons> holding the buttons' icons (<span data-icon="home">…).
 * The location page's map script (`map.script`, e.g. maps/2026.js below
 * /assets/js/) adapts the map before getMap() resolves.
 */
import { grantConsent, hasConsent } from "../core/consent.js";

// Fallback without the Fullscreen API (e.g. iPhone Safari): the map covers
// the viewport via CSS
const FULLSCREEN_CLASS = "map-fullscreen";

export function createMapModule() {
  let map;
  let leafletPromise = null;
  let mapReadyPromise = null;
  let mapReadyResolve = null;

  const loadLeaflet = () => {
    if (!leafletPromise) {
      // Plugins extend the global L when evaluated, so load Leaflet first
      leafletPromise = import("leaflet")
        .then((L) => {
          window.L = L.default;
          return Promise.all([import("leaflet.locatecontrol"), import("leaflet-providers")]);
        })
        .then(([locateControl]) => {
          window.L.control.locate = locateControl.locate;
          return window.L;
        });
    }
    return leafletPromise;
  };

  // Resolves once loaded (or failed, the map then works unstyled)
  const loadStylesheet = (href) =>
    new Promise((resolve) => {
      if (!href) {
        resolve();
        return;
      }
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = link.onerror = resolve;
      document.head.append(link);
    });

  // Default export of the map script, called with the map, e.g. to add markers
  const runScript = async (src) => {
    if (!src) {
      return;
    }
    try {
      const { default: adaptMap } = await import(/* @vite-ignore */ src);
      adaptMap(map);
    } catch (error) {
      console.error(`Map script ${src} failed:`, error);
    }
  };

  // Button icon from the page's template, e.g. icon(mapEl, "home", "★"),
  // else the character (e.g. in a site's own location layout)
  const icon = (mapEl, name, fallback) => {
    const svg = mapEl.querySelector("template[data-map-icons]")?.content.querySelector(`[data-icon="${name}"] svg`);
    return svg ? svg.cloneNode(true) : document.createTextNode(fallback);
  };

  // Shows icon and name on a map button
  const setButton = (button, iconNode, title = "") => {
    button.replaceChildren(iconNode);
    button.title = title;
    button.setAttribute("aria-label", title);
  };

  // Map button in a Leaflet bar of its own, e.g. at "topleft"; a link like
  // Leaflet's own buttons (zoom, locate), so that Leaflet styles it
  const addButton = (L, position, onClick) => {
    const button = L.DomUtil.create("a", "map-button");
    button.href = "#";
    button.setAttribute("role", "button");
    L.DomEvent.on(button, "click", (event) => {
      L.DomEvent.preventDefault(event);
      onClick();
    });

    const control = L.control({ position });
    control.onAdd = () => {
      const bar = L.DomUtil.create("div", "leaflet-bar");
      bar.append(button);
      L.DomEvent.disableClickPropagation(bar);
      return bar;
    };
    control.addTo(map);
    return button;
  };

  // Fullscreen button, apart from the navigation (top left) where people
  // look for "close" in fullscreen: native fullscreen where available, else
  // CSS (Escape exits it like native fullscreen)
  const addFullscreen = (L, mapEl, lang) => {
    const enterIcon = icon(mapEl, "fullscreen", "⛶");
    const exitIcon = icon(mapEl, "fullscreen-exit", "✕");
    const isFullscreen = () => document.fullscreenElement === mapEl || mapEl.classList.contains(FULLSCREEN_CLASS);

    // CSS fullscreen: the page behind the map is inert (e.g. Tab skips it),
    // like with native fullscreen; inert = all siblings of the map and of
    // its ancestors, restored on exit
    let inertEls = [];
    const setPageInert = (inert) => {
      inertEls.forEach((el) => (el.inert = false));
      inertEls = [];
      for (let el = mapEl; inert && el !== document.body; el = el.parentElement) {
        const siblings = [...el.parentElement.children].filter((sibling) => sibling !== el && !sibling.inert);
        siblings.forEach((sibling) => (sibling.inert = true));
        inertEls.push(...siblings);
      }
    };

    const showState = () => {
      if (isFullscreen()) {
        setButton(button, exitIcon, lang?.fullscreen_exit);
      } else {
        setButton(button, enterIcon, lang?.fullscreen);
      }
    };

    const update = () => {
      showState();
      map.invalidateSize();
    };

    const toggle = () => {
      if (!document.fullscreenEnabled) {
        setPageInert(mapEl.classList.toggle(FULLSCREEN_CLASS));
        update();
      } else if (isFullscreen()) {
        document.exitFullscreen();
      } else {
        mapEl.requestFullscreen();
      }
    };

    const button = addButton(L, "topright", toggle);
    showState();

    if (document.fullscreenEnabled) {
      mapEl.addEventListener("fullscreenchange", update);
      return;
    }
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isFullscreen()) {
        toggle();
      }
    });
  };

  const createMap = async (L, mapEl, config, lang) => {
    map = L.map(mapEl).setView(config.home_coord, config.default_zoom);
    L.tileLayer.provider(config.map_provider).addTo(map);

    const home = addButton(L, "topleft", () => map.flyTo(config.home_coord, config.default_zoom));
    setButton(home, icon(mapEl, "home", "★"), lang?.focus_conf);

    L.control.locate({
      flyTo: true,
      strings: { title: lang?.focus_me },
    }).addTo(map);

    addFullscreen(L, mapEl, lang);

    // Space activates the map's link buttons (Leaflet's, the locate
    // plugin's, the theme's) like real buttons, instead of scrolling
    mapEl.addEventListener("keydown", (event) => {
      if (event.key !== " " || !event.target.matches('.leaflet-control a[role="button"]')) {
        return;
      }
      event.preventDefault();
      event.target.click();
    });

    await runScript(config.script);
    mapReadyResolve(map);
  };

  const init = (config, lang) => {
    const mapEl = document.getElementById("map");
    if (!config || !mapEl) {
      return;
    }

    // Prevent double initialization
    if (mapReadyPromise) {
      return;
    }

    mapReadyPromise = new Promise((resolve) => {
      mapReadyResolve = resolve;
    });

    const load = () =>
      Promise.all([loadLeaflet(), loadStylesheet(mapEl.dataset.mapCss)]).then(([L]) => createMap(L, mapEl, config, lang));

    // Privacy: contact the tile provider only once the visitor asks for the
    // map (consent button is omitted with `click_to_load: false`), e.g.
    // "OpenStreetMap" for "OpenStreetMap.Mapnik" as named in the consent box
    const provider = config.map_provider.split(".")[0];
    const loadButton = mapEl.querySelector("[data-map-load]");
    if (!loadButton || hasConsent(provider)) {
      mapEl.querySelector(".map-consent")?.remove();
      load();
      return;
    }

    // Keep the keyboard focus, which the removed button held, on the map
    loadButton.addEventListener("click", () => {
      grantConsent(provider);
      mapEl.querySelector(".map-consent")?.remove();
      load().then(() => mapEl.focus());
    }, { once: true });
  };

  const getMap = () => {
    if (map) {
      return Promise.resolve(map);
    }
    return mapReadyPromise || Promise.resolve(null);
  };

  return { init, getMap };
}
