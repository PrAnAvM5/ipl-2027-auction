-- The last finished match of the practice season as it looks on match night: no dot balls, marked provisional.
with last as (select m.id from matches m join games g on g.id = m.game_id where g.name = 'Game by bots' and g.own_matches and m.status = 'done' order by m.starts_at desc limit 1),
 mark as (update matches set provisional = true where id in (select id from last) returning id, home, away),
 dots as (update match_points p set points = points - (breakdown ->> 'dots')::int, breakdown = breakdown - 'dots' from last where p.match_id = last.id and breakdown ? 'dots' returning 1)
select 'SC practice ' || home || ' v ' || away || ', dots taken from ' || (select count(*) from dots) || ' bowlers' from mark;
