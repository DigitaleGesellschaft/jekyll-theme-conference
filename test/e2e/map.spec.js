import { expect, test } from "@playwright/test";
import { ready, track } from "./helpers.js";

test("map loads third-party tiles only after consent click", async ({ page }) => {
  const log = await track(page);

  await page.goto("location/");
  await ready(page);
  await expect(page.locator("#map .leaflet-container, #map.leaflet-container")).toHaveCount(0);
  expect(log.external).toEqual([]);

  // Map API resolves once the visitor loads the map, after the location
  // page's map script (`map.script`) added its marker
  const mapPromise = page.evaluate(() =>
    window.conference.map.getMap().then((map) => {
      let markers = 0;
      map.eachLayer((layer) => (markers += layer instanceof L.CircleMarker));
      return markers;
    }),
  );
  await page.getByRole("button", { name: "Load map" }).click();

  expect(await mapPromise).toBe(1);
  await expect(page.locator("#map.leaflet-container")).toHaveCount(1);
  expect(log.external.length).toBeGreaterThan(0);
  expect(log.failed).toEqual([]);
  expect(log.errors).toEqual([]);

  // The lazy chunk must not load the theme a second time (as a module
  // without the page's ?t= query)
  const entryLoads = await page.evaluate(() => performance.getEntriesByType("resource").filter((entry) => entry.name.includes("conference.bundle.js")).length);
  expect(entryLoads).toBe(1);

  // Consent remembered across visits, e.g. in a new tab
  const newPage = await page.context().newPage();
  await track(newPage);
  await newPage.goto("location/");
  await expect(newPage.locator("#map.leaflet-container")).toHaveCount(1);
  await expect(newPage.locator("#map .map-consent")).toHaveCount(0);
});

test("map labels and areas: centred, sized to their text, in theme colours", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("location/");
  await ready(page);
  await page.getByRole("button", { name: "Load map" }).click();

  // Label: dark text on the light map tiles, also in dark mode
  // (retried until the map's stylesheet loaded)
  const label = page.locator("#map .map-label");
  await expect(label).toHaveCSS("color", "rgb(0, 0, 0)");

  // Centred on its point, on one line (retried until the map settled)
  const offset = () =>
    page.evaluate(async () => {
      const map = await window.conference.map.getMap();
      let marker;
      map.eachLayer((layer) => (marker = layer instanceof L.Marker ? layer : marker));
      const point = map.latLngToContainerPoint(marker.getLatLng());
      const container = map.getContainer().getBoundingClientRect();
      const box = marker.getElement().getBoundingClientRect();
      return Math.max(Math.abs(box.left + box.width / 2 - container.left - point.x), Math.abs(box.top + box.height / 2 - container.top - point.y));
    });
  await expect.poll(offset).toBeLessThan(2);
  expect((await label.boundingBox()).height).toBeLessThan(40);

  // Area in the primary colour
  const primary = await page.evaluate(() => {
    const el = document.body.appendChild(document.createElement("div"));
    el.style.color = "var(--bs-primary)";
    return getComputedStyle(el).color;
  });
  await expect(page.locator("#map path.map-area")).toHaveCSS("stroke", primary);
});

// Location page with the map loaded
const loadMap = async (page) => {
  await page.goto("location/");
  await ready(page);
  await page.getByRole("button", { name: "Load map" }).click();
  await page.evaluate(() => window.conference.map.getMap());
};

// Box of the whole viewport, e.g. of the map in fullscreen
const viewportBox = (page) => ({ x: 0, y: 0, ...page.viewportSize() });

test("map buttons: venue pin, icons centred", async ({ page }) => {
  await loadMap(page);

  // Venue button shows a pin, not a star
  await expect(page.getByRole("button", { name: "Center map on conference location" }).locator("svg.bi-geo-alt-fill")).toHaveCount(1);

  // Icons centred in their buttons, like the locate button's arrow
  const offCentre = await page.evaluate(() =>
    [...document.querySelectorAll("#map .map-button")].map((button) => {
      const outer = button.getBoundingClientRect();
      const inner = button.querySelector("svg").getBoundingClientRect();
      return Math.max(Math.abs(inner.left - outer.left - (outer.right - inner.right)), Math.abs(inner.top - outer.top - (outer.bottom - inner.bottom)));
    }),
  );
  expect(offCentre).toHaveLength(2);
  expect(Math.max(...offCentre)).toBeLessThan(1);
});

test("map buttons work by keyboard like buttons: Enter and Space", async ({ page }) => {
  // Instant scrolling: the focused map scrolls into view after loading
  await page.emulateMedia({ reducedMotion: "reduce" });
  await loadMap(page);
  const zoom = () => page.evaluate(() => window.conference.map.getMap().then((map) => map.getZoom()));
  const start = await zoom();

  // Leaflet's own buttons (zoom), without scrolling the page
  await page.getByRole("button", { name: "Zoom in" }).focus();
  const scroll = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Space");
  await expect.poll(zoom).toBe(start + 1);
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);

  // The theme's buttons (fullscreen)
  await page.getByRole("button", { name: "Show map in fullscreen" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Exit fullscreen" })).toBeVisible();
  await page.getByRole("button", { name: "Exit fullscreen" }).press("Enter");
  await expect(page.getByRole("button", { name: "Show map in fullscreen" })).toBeVisible();
});

test("map: taller embed, fullscreen button", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadMap(page);

  const map = page.locator("#map");
  const embedded = await map.boundingBox();
  expect(embedded.height).toBeGreaterThanOrEqual(0.6 * 900 - 1);

  // Fullscreen button alone in the top-right corner
  await expect(page.locator("#map .leaflet-top.leaflet-right").getByRole("button", { name: "Show map in fullscreen" })).toHaveCount(1);

  // Native fullscreen covers the viewport, the button restores the map
  await page.getByRole("button", { name: "Show map in fullscreen" }).click();
  await expect.poll(() => map.boundingBox()).toEqual(viewportBox(page));
  await expect(page.getByRole("button", { name: "Exit fullscreen" })).toBeVisible();

  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect.poll(() => map.boundingBox()).not.toEqual(viewportBox(page));
  expect((await map.boundingBox()).height).toBeCloseTo(embedded.height, 0);
  await expect(page.getByRole("button", { name: "Show map in fullscreen" })).toBeVisible();
});

test("map fullscreen falls back to CSS without the Fullscreen API", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Document.prototype, "fullscreenEnabled", { get: () => false }));
  await loadMap(page);

  // Covers the viewport; button and Escape restore the map
  const map = page.locator("#map");
  const fullscreen = page.getByRole("button", { name: "Show map in fullscreen" });
  await fullscreen.click();
  await expect(map).toHaveClass(/map-fullscreen/);
  expect(await map.boundingBox()).toEqual(viewportBox(page));

  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect(map).not.toHaveClass(/map-fullscreen/);

  await fullscreen.click();
  await page.keyboard.press("Escape");
  await expect(map).not.toHaveClass(/map-fullscreen/);
  await expect(fullscreen).toBeVisible();
});

test("map fullscreen without the Fullscreen API keeps the keyboard on the map", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Document.prototype, "fullscreenEnabled", { get: () => false }));
  await loadMap(page);

  // Tab never reaches the page hidden behind the map
  await page.getByRole("button", { name: "Show map in fullscreen" }).click();
  const outside = [];
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    outside.push(await page.evaluate(() => {
      const el = document.activeElement;
      return el === document.body || el.closest("#map") ? null : el.outerHTML.slice(0, 80);
    }));
  }
  expect(outside.filter(Boolean)).toEqual([]);

  // The page is usable again after leaving fullscreen
  await page.keyboard.press("Escape");
  await expect(page.locator("[inert]")).toHaveCount(0);
});
