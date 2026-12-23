-- Демонстрационные данные: два предприятия для проверки изоляции. Все имена вымышлены.
INSERT INTO businesses (id, name, timezone, default_locale, address, phone, slot_step_min) VALUES
  ('demo-salon', 'Салон «Демо»', 'Asia/Almaty', 'ru', 'г. Алматы, ул. Примерная, 1', '+7 700 000 00 00', 30),
  ('demo-barber', 'Demo Barbershop', 'Asia/Tashkent', 'uz', 'Toshkent, Namuna ko''chasi, 1', '+998 90 000 00 00', 30);

INSERT INTO staff (id, business_id, name) VALUES
  (1, 'demo-salon', 'Айгуль'), (2, 'demo-salon', 'Динара'), (3, 'demo-barber', 'Jasur');

INSERT INTO services (id, business_id, name_ru, name_kk, name_uz, name_en, duration_min, price, currency) VALUES
  (1, 'demo-salon', 'Стрижка', 'Шаш қию', 'Soch olish', 'Haircut', 60, 7000, 'KZT'),
  (2, 'demo-salon', 'Маникюр', 'Маникюр', 'Manikyur', 'Manicure', 90, 9000, 'KZT'),
  (3, 'demo-salon', 'Окрашивание', 'Шаш бояу', 'Soch bo''yash', 'Hair colouring', 120, 20000, 'KZT'),
  (4, 'demo-barber', 'Мужская стрижка', 'Ерлер шаш қиюы', 'Erkaklar soch turmagi', 'Men''s haircut', 45, 100000, 'UZS');

INSERT INTO staff_services (business_id, staff_id, service_id) VALUES
  ('demo-salon', 1, 1), ('demo-salon', 1, 3), ('demo-salon', 2, 1), ('demo-salon', 2, 2), ('demo-barber', 3, 4);

INSERT INTO working_hours (business_id, staff_id, weekday, start_min, end_min)
SELECT s.business_id, s.id, d.value, h.start_min, h.end_min
FROM staff s
JOIN json_each('[1,2,3,4,5,6]') d
JOIN (SELECT 600 AS start_min, 780 AS end_min UNION ALL SELECT 840, 1140) h;
