-- Seed only configuration, not local identities, demo tokens or fake Auth users.
DO $$
DECLARE item jsonb; category uuid;
BEGIN
  FOR item IN SELECT value FROM jsonb_array_elements('[
    {"name":"Packaging","slug":"packaging","key":"material","values":["kraft","plastic"]},
    {"name":"Apparel & Uniforms","slug":"apparel-uniforms","key":"colour","values":["navy","white"]},
    {"name":"Electronic Components","slug":"electronic-components","key":"grade","values":["standard","industrial"]},
    {"name":"Food Ingredients","slug":"food-ingredients","key":"grade","values":["food","organic"]},
    {"name":"Industrial Supplies","slug":"industrial-supplies","key":"material","values":["steel","aluminium"]},
    {"name":"Office & Hospitality","slug":"office-hospitality","key":"colour","values":["black","white"]}
  ]'::jsonb) LOOP
    INSERT INTO market.categories(name,slug) VALUES(item->>'name',item->>'slug')
      RETURNING id INTO category;
    INSERT INTO market.attribute_schemas(category_id,version,definitions)
    VALUES(category,1,jsonb_build_object(
      item->>'key',jsonb_build_object('label',item->>'key','required',true,'values',item->'values'),
      'size',jsonb_build_object('label','Size','required',true,'values',jsonb_build_array('small','large'))));
    INSERT INTO market.category_rules(category_id,moq,pack_size,lead_time_days)
    VALUES(category,100,10,7);
  END LOOP;
END $$;
INSERT INTO market.commission_rules(rate_bps,starts_at)
VALUES(1000,'2026-01-01T00:00:00Z');
