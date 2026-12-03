-- Claude Code prompts used to keep a pasted image only as the text "[image]". Images are kept now, but a transcript
-- Claude Code has since deleted can't be read again, so say what happened. A transcript still on disk is parsed again
-- on the next scan (the parse version is part of its stamp), which puts its images back.
UPDATE chats SET messages = (
  SELECT json_group_array(
    CASE WHEN json_extract(m.value, '$.role') = 'user'
      THEN json_set(m.value, '$.text', replace(json_extract(m.value, '$.text'), '[image]', '[image removed]'))
      ELSE json(m.value)
    END ORDER BY m.key)
  FROM json_each(chats.messages) AS m
)
WHERE source = 'claude-code' AND messages LIKE '%[image]%';
