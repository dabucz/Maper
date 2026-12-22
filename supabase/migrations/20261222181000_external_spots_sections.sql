-- A via ferrata merged from several OSM ways keeps its sections: [{id: 'osm:way/…', name, scale}], up to 60.
alter table public.external_spots add column sections jsonb;
