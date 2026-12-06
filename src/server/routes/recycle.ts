import { all, get, json } from '../db.ts';
import { GET, notFound, intParam, UAE_CITIES } from '../http.ts';

export function siteJson(s: any) {
  return {
    id: s.id, name: s.name, provider: s.provider, city: s.city, address: s.address, lat: s.lat, lng: s.lng, hours: json<Record<string, string>>(s.hours, {}),
    contact: s.contact, restrictions: s.restrictions, prep_notes: s.prep_notes, source: s.source, verified_at: s.verified_at, is_example: !!s.is_example,
    accepts: all<any>('SELECT t.slug, t.name, t.specialist FROM site_accepts a JOIN item_types t ON t.id = a.item_type_id WHERE a.site_id = ? ORDER BY t.name', s.id),
    kind: 'recycler_dropoff', // distinct from meeting points and locker stations
  };
}
const dist = (a: number, b: number, c: number, d: number) => Math.hypot((a - c) * 111, (b - d) * 100);

GET('/api/recycle/sites', (c) => {
  const q = c.query; const where = ['s.active = 1']; const p: any[] = [];
  const city = q.get('city'); if (city && UAE_CITIES.includes(city)) { where.push('s.city = ?'); p.push(city); }
  const item = q.get('item'); let itemRow: any = null;
  if (item) {
    itemRow = get<any>('SELECT * FROM item_types WHERE slug = ? AND active = 1', item);
    where.push('s.id IN (SELECT a.site_id FROM site_accepts a JOIN item_types t ON t.id = a.item_type_id WHERE t.slug = ?)'); p.push(item);
  }
  const grp = q.get('group'); if (grp) { where.push('s.id IN (SELECT a.site_id FROM site_accepts a JOIN item_types t ON t.id = a.item_type_id WHERE t.grp = ?)'); p.push(grp); }
  const text = (q.get('q') || '').trim().slice(0, 60); if (text) { where.push('(s.name LIKE ? OR s.provider LIKE ? OR s.address LIKE ?)'); p.push(...Array(3).fill(`%${text}%`)); }
  let sites = all<any>(`SELECT s.* FROM recycler_sites s WHERE ${where.join(' AND ')} ORDER BY s.city, s.name`, ...p).map(siteJson);
  const lat = Number(q.get('lat')), lng = Number(q.get('lng'));
  if (q.get('lat') && Number.isFinite(lat) && Number.isFinite(lng)) sites = sites.map((s: any) => ({ ...s, distance_km: Math.round(dist(lat, lng, s.lat, s.lng) * 10) / 10 })).sort((a: any, b: any) => a.distance_km - b.distance_km);
  let empty: string | null = null;
  if (!sites.length) {
    empty = itemRow?.specialist
      ? `${itemRow.name} need specialist handling. No listed location here is confirmed to accept them. ${itemRow.guidance} Contact your local authority or the manufacturer for guidance before moving the item.`
      : itemRow ? `No listed location accepts "${itemRow.name}"${city ? ` in ${city}` : ''}. Try another emirate, remove the city filter, or check manufacturer take-back and municipality guidance.`
      : 'No locations match these filters. Try clearing a filter.';
  }
  return { sites, item: itemRow && { slug: itemRow.slug, name: itemRow.name, guidance: itemRow.guidance, specialist: !!itemRow.specialist }, empty_reason: empty,
    notice: 'Locations are labelled examples for this demo unless a source and verification date are shown. Always confirm with the provider before travelling. Viewing a route or planning a drop-off does not count as recycling.' };
});
GET('/api/recycle/sites/:id', (c) => {
  const s = get<any>('SELECT * FROM recycler_sites WHERE id = ? AND active = 1', intParam(c, 'id'));
  if (!s) throw notFound('Location not found.');
  return siteJson(s);
});
GET('/api/recycle/groups', () => all<any>('SELECT DISTINCT grp FROM item_types WHERE active = 1 ORDER BY grp').map((r) => r.grp));
