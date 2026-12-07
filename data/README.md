# Offline data

`world.js` combines airports from [OurAirports](https://ourairports.com/data/) and land outlines from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/). Both datasets are public domain. See the repository README and `tools/dataset.py` for regeneration.

`map-geography.js` contains simplified Natural Earth 1:110m land boundaries and country-label positions. Source revision: `ca96624a56bd078437bca8184e78163e5039ad19` of [Natural Earth Vector](https://github.com/nvkelso/natural-earth-vector). Regenerate with `python3 tools/map-geography.py ne_110m_admin_0_boundary_lines_land.geojson ne_110m_admin_0_countries.geojson`. Boundaries are for orientation only.


### Runway footprint and simulator alignment

Run `npm run data:runways` to package the pinned [OurAirports runway dataset](https://ourairports.com/help/data-dictionary.html#dataset-runwayscsv). Surveyed end centres set the physical footprint; width offsets are measured perpendicular to the centreline. The renderer keeps published length and displaced thresholds separate, uses letters/numbers recorded in the source and labels published true headings with °T. A thin overview symbol is used only when the true width is too small to draw at that scale. Closed surfaces and records without coordinates for both ends are omitted.

The offline dataset knows runways, not simulator-specific taxiway, apron or parking geometry. This is intentionally a runway schematic, not a reconstruction of installed MSFS scenery. For example, the pinned UUDD 13C / 31C record gives approximately 2,370 × 53 metres with no displaced threshold recorded. If the aircraft appears past that end, compare the scenery's actual end coordinates against the same aircraft position; do not extend the runway or move the marker on the basis of the screenshot.
