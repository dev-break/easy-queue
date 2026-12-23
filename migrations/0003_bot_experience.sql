-- Сообщения бота, которые он уберёт, когда ответит снова: {"ids": [...], "keyboard": true|false}.
ALTER TABLE conversations ADD COLUMN screen TEXT;
-- Приветствие, написанное моделью: {"key": "...", "texts": {"ru": "...", ...}}. key меняется вместе с описанием и услугами.
ALTER TABLE businesses ADD COLUMN greeting TEXT;
