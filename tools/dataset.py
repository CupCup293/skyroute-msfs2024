"""Build the bundled offline dataset from OurAirports CSV and Natural Earth GeoJSON."""
import csv
import json
import re
import sys
from pathlib import Path

def build(csv_path, geo_path):
    ranks = {'small_airport': 1, 'medium_airport': 2, 'large_airport': 3}
    airports = {}
    with open(csv_path, encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            rank = ranks.get(row['type'])
            if not rank:
                continue
            code = row.get('icao_code') or (row['ident'] if rank > 1 else '')
            if not re.fullmatch(r'[A-Z0-9]{4}', code):
                continue
            lat, lon = float(row['latitude_deg']), float(row['longitude_deg'])
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                continue
            if code not in airports or (rank > airports[code][-1]):
                airports[code] = [code, row['iata_code'], row['name'], round(lat, 5), round(lon, 5), rank]
    rings = []
    geo = json.loads(Path(geo_path).read_text(encoding='utf-8'))
    for f in geo['features']:
        g = f['geometry']
        polygons = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
        for polygon in polygons:
            for ring in polygon:
                rings.append([[round(lon, 3), round(lat, 3)] for lon, lat in ring])
    return {'airports': sorted(airports.values()), 'land': rings}

if __name__ == '__main__':
    data = build(*sys.argv[1:3])
    output = Path(__file__).resolve().parents[1] / 'data' / 'world.js'
    output.write_text('globalThis.SkyWorld = ' + json.dumps(data, separators=(',', ':'), ensure_ascii=True) + ';\n', encoding='utf-8')
    print(f"{len(data['airports'])} airports, {len(data['land'])} rings")
