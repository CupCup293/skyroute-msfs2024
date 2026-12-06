# Offline data

`world.js` combines airports from [OurAirports](https://ourairports.com/data/) and land outlines from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/). Both datasets are public domain. See the repository README and `tools/dataset.py` for regeneration.

`map-geography.js` contains simplified Natural Earth 1:110m land boundaries and country-label positions. Source revision: `ca96624a56bd078437bca8184e78163e5039ad19` of [Natural Earth Vector](https://github.com/nvkelso/natural-earth-vector). Regenerate with `python3 tools/map-geography.py ne_110m_admin_0_boundary_lines_land.geojson ne_110m_admin_0_countries.geojson`. Boundaries are for orientation only.
