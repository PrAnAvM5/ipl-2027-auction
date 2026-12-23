-- Season scoring: matches, Dream11 points, Power Surge, Kill Switch and the leaderboard.
-- Points per player per match are worked out by scripts/import_scores.ts from Cricsheet's ball-by-ball
-- files. Everything about who gets them (ownership, surges, kills, corrections) is decided here, when
-- the table is read, so a late correction or trade never needs a recount.

alter table public.game_settings
  add column surges_per_team   int  not null default 5,
  add column kills_per_team    int  not null default 1,
  add column power_lock_minutes int not null default 60,
  -- The one team that may see player forecasts.
  add column main_admin_code   text not null default 'CSK' references public.franchises (code);

-- Cricsheet's permanent player id. Names are never used to match, because two players can share one.
alter table public.players add column cricsheet_id text unique;
update public.players p set cricsheet_id = v.cid from (values
  ('Akeal Hosein', '4d7f517e'),
  ('Anshul Kamboj', 'fcc21ace'),
  ('Avesh Khan', 'eef2536f'),
  ('Ayush Mhatre', 'b2b4f545'),
  ('Dewald Brevis', '844e79d1'),
  ('Gurjapneet Singh', 'cc61ee8f'),
  ('Jack Edwards', 'f787e0eb'),
  ('Jamie Overton', '59559bc2'),
  ('Kartik Sharma', '7b679de5'),
  ('Mukesh Choudhary', '765a4731'),
  ('Nathan Smith', '05b1aef8'),
  ('Nitish Rana', 'fb2d1dda'),
  ('Noor Ahmad', 'efc04be7'),
  ('Prashant Veer', 'e148e6bd'),
  ('Rahul Chahar', '2ed569a0'),
  ('Ramakrishna Ghosh', 'dee07622'),
  ('Ruturaj Gaikwad', '45a43fe2'),
  ('Samant Jakhar', 'ec181c76'),
  ('Sanju Samson', 'a4cc73aa'),
  ('Sarfaraz Khan', 'f088b960'),
  ('Shivam Dube', 'a4e37e47'),
  ('Shreyas Gopal', '7a8bd078'),
  ('Tushar Deshpande', '46a9bea1'),
  ('Urvil Patel', 'cf59b3f0'),
  ('Aryaman Singh', '29d8f4f5'),
  ('Ashutosh Sharma', '84d9c311'),
  ('Ashwin Hebbar', 'b11d8647'),
  ('Auqib Nabi', '7c3c0337'),
  ('Axar Patel', '2e171977'),
  ('David Miller', 'd67d5f00'),
  ('Jaydev Unadkat', '1e66c162'),
  ('KL Rahul', 'b17e2f24'),
  ('Kyle Jamieson', '68c56d09'),
  ('Lungi Ngidi', 'f834dcfc'),
  ('Madhav Tiwari', 'fb5f69e4'),
  ('Mahli Beardman', 'b5a12740'),
  ('Mukesh Kumar', '2cffab74'),
  ('Paul Walter', '57590dbb'),
  ('Prithvi Shaw', '8b3e9c7c'),
  ('Rishabh Pant', '919a3be2'),
  ('Sahil Parakh', '926c7443'),
  ('Sameer Rizvi', 'f89d3b11'),
  ('Sonny Baker', '78c12883'),
  ('Sukhdeep Singh Bajwa', '889e817b'),
  ('Tripurana Vijay', '51ec3919'),
  ('Tristan Stubbs', '85b3fab2'),
  ('Vipraj Nigam', '5ffc0565'),
  ('Vivek Shelar', '386a79ff'),
  ('Zeeshan Ansari', '36619795'),
  ('Anrich Nortje', 'acdc62f5'),
  ('Anuj Rawat', 'c8f5f961'),
  ('Arshad Khan', '12314277'),
  ('Ashok Sharma', '50c09020'),
  ('Glenn Phillips', '9a46c4e5'),
  ('Harshal Patel', 'f986ca1a'),
  ('Jason Holder', '0f721006'),
  ('Jayant Yadav', '81049310'),
  ('Jos Buttler', '99b75528'),
  ('Kagiso Rabada', 'e62dd25d'),
  ('Kumar Kushagra', '57ca01b3'),
  ('Manav Suthar', '025c4400'),
  ('Md Kounain Quraishi', '26d4bd85'),
  ('Mohammed Siraj', '2f49c897'),
  ('Nishant Sindhu', '3cea23da'),
  ('Prasidh Krishna', '85e0cf10'),
  ('R Sai Kishore', 'c7a995d3'),
  ('Rahul Tewatia', '39a2dfa8'),
  ('Rashid Khan', '5f547c8b'),
  ('Sai Sudharsan', 'd5130a30'),
  ('Shubman Gill', 'b4b99816'),
  ('Suryansh Shedge', '970ddd24'),
  ('Tom Banton', '25f7b7d6'),
  ('Washington Sundar', 'f19ccfad'),
  ('Yash Rathod', '5e941faa'),
  ('Angkrish Raghuvanshi', 'd7017798'),
  ('Anukul Roy', 'e4cdf230'),
  ('Ben Stokes', 'e087956b'),
  ('Cameron Green', 'eaa76d3c'),
  ('Dan Lawrence', '4b685e2d'),
  ('Finn Allen', 'bf74b130'),
  ('Harshit Rana', '77b1aa15'),
  ('Kartik Tyagi', '5d2eea49'),
  ('Manish Pandey', '93b4fc78'),
  ('Nehal Wadhera', 'd1a60072'),
  ('Prashant Solanki', 'c695b423'),
  ('Rahul Tripathi', '77255a9e'),
  ('Ramandeep Singh', 'be24ead0'),
  ('Rinku Singh', '0a509d6b'),
  ('Rovman Powell', '650d5e49'),
  ('Sairaj Patil', '79b35258'),
  ('Sarthak Ranjan', 'd7cdefa9'),
  ('Saurabh Dubey', '11061889'),
  ('Shamar Joseph', '97290faf'),
  ('Sunil Narine', '9d430b40'),
  ('Tim Seifert', '4663bd23'),
  ('Vaibhav Arora', '7c3b3b78'),
  ('Varun Chakravarthy', '5b7ab5a9'),
  ('Yudhvir Singh', '4885bbe6'),
  ('Abdul Samad', '8e514b4c'),
  ('Aiden Markram', '6a26221c'),
  ('Akash Singh', 'b483905d'),
  ('Akshat Raghuwanshi', 'd8d67045'),
  ('Arjun Tendulkar', '44aac2f0'),
  ('Arshin Kulkarni', '2d140b79'),
  ('Ayush Badoni', '872b03f7'),
  ('Deepak Chahar', '23eeb873'),
  ('Digvesh Rathi', '13fc5c6d'),
  ('Dushmantha Chameera', '327b58d3'),
  ('Emanjot Singh Chahal', '1a4900b4'),
  ('Josh Inglis', '989889ff'),
  ('Kuldeep Yadav', '8d2c70ad'),
  ('Mayank Yadav', 'b1ad996b'),
  ('Mohsin Khan', 'c33d8116'),
  ('Mukul Choudhary', '1c84109e'),
  ('Nicholas Pooran', '3241e3fd'),
  ('Prince Yadav', '80b2fb19'),
  ('Raj Limbani', '04d1cdd2'),
  ('Sam Curran', 'e94915e6'),
  ('Shahbaz Ahmed', 'f9e6e7ef'),
  ('Spencer Johnson', '83c3e8e3'),
  ('Uday Saharan', '09919b95'),
  ('Arshdeep Singh', '244048f6'),
  ('Ashwani Kumar', 'd45c29b1'),
  ('Corbin Bosch', '172dff15'),
  ('Jasprit Bumrah', '462411b3'),
  ('Jhathavedh Subramanyan', 'eb19d010'),
  ('Kartik Yadav', '3f906330'),
  ('Krish Bhagat', 'e48a4814'),
  ('Matheesha Pathirana', '64839cb3'),
  ('Mitchell Santner', 'e4a0deae'),
  ('Naman Dhir', 'fffa744b'),
  ('Quinton de Kock', '372455c4'),
  ('Raghu Sharma', '5b615e7c'),
  ('Raj Bawa', 'ba6b2f91'),
  ('Rohit Sharma', '740742ef'),
  ('Ryan Rickelton', 'e66732f8'),
  ('SDNV Prasad', '5b7c8d40'),
  ('Shardul Thakur', '1abb78f8'),
  ('Sherfane Rutherford', 'd014d5ac'),
  ('Suryakumar Yadav', '271f83cd'),
  ('Tilak Varma', 'b0482a1d'),
  ('Will Jacks', '9caf69a1'),
  ('Akash Deep', '0a67aec0'),
  ('Aman Khan', '378daa89'),
  ('Azmatullah Omarzai', '8f6dd463'),
  ('Ben Dwarshuis', 'e1b9f3a9'),
  ('Cooper Connolly', 'fe366f34'),
  ('Gurnoor Brar', '99258814'),
  ('Hardik Pandya', 'dbe50b21'),
  ('Harpreet Brar', 'c05edf8e'),
  ('Kartik Chadha', 'a0b59259'),
  ('Marcus Stoinis', 'd9273ee7'),
  ('Musheer Khan', 'd621b427'),
  ('Nikhil Chaudhary', '1f84183a'),
  ('Prabhsimran Singh', '9418198b'),
  ('Priyansh Arya', 'b5797845'),
  ('Richard Gleeson', '402f8494'),
  ('Shashank Singh', '26989d80'),
  ('Shreyas Iyer', '85ec8e33'),
  ('Tejasvi Dahiya', 'f12fe2a1'),
  ('Trent Boult', 'a818c1be'),
  ('Vijaykumar Vyshak', '54e52590'),
  ('Vishnu Vinod', '0494fa6e'),
  ('Xavier Bartlett', '3b53243a'),
  ('Yash Thakur', '4b31f3a3'),
  ('Yuzvendra Chahal', '57ee1fde'),
  ('Abhinandan Singh', '82c10dac'),
  ('Badal Rawat', '5b437ef5'),
  ('Bhuvneshwar Kumar', '2e81a32d'),
  ('Devdutt Padikkal', '2c25d4f5'),
  ('Jacob Duffy', 'dadbdb68'),
  ('Jitesh Sharma', '800d2d97'),
  ('Jordan Cox', 'ff154ecd'),
  ('Josh Hazlewood', '03806cf8'),
  ('Kanishk Chouhan', '4014f320'),
  ('Krunal Pandya', '5b8c830e'),
  ('Nuwan Thushara', 'ee1b6c27'),
  ('Phil Salt', '3d284ca3'),
  ('Pratyush Kumar', '87657dc6'),
  ('Rajat Patidar', 'c740ea83'),
  ('Rasikh Salam Dar', 'b8527c3d'),
  ('Romario Shepherd', 'c5aef772'),
  ('Shahrukh Khan', '7dcb9bc9'),
  ('Suyash Sharma', '9440ef41'),
  ('Tim David', 'f1f99156'),
  ('Tom Curran', 'e86754b2'),
  ('Venkatesh Iyer', 'a24be938'),
  ('Vicky Ostwal', '996e8568'),
  ('Virat Kohli', 'ba607b88'),
  ('Yash Dayal', '7210d461'),
  ('Aman Rao', 'd25e7bb5'),
  ('Brijesh Sharma', '133bbd61'),
  ('Dasun Shanaka', '3ff033bb'),
  ('Dhruv Jurel', 'bcf325d2'),
  ('Donovan Ferreira', 'f0af99a7'),
  ('James Coles', '9c643d7b'),
  ('Jofra Archer', '5574750c'),
  ('Kodimela Himateja', '7bdcc4d2'),
  ('Lhuan-dre Pretorius', '60aa2db3'),
  ('M Siddharth', 'cf0ccafa'),
  ('Mohammed Shami', '8cf9814c'),
  ('Nahid Rana', '5318ee68'),
  ('Nandre Burger', '465aa633'),
  ('Pukhraj Mann', '4a9a8c3d'),
  ('Ravi Bishnoi', 'df064e1a'),
  ('Ravindra Jadeja', 'fe93fd9d'),
  ('Riyan Parag', '04a418e8'),
  ('Sandeep Sharma', 'ce820073'),
  ('Shubham Dubey', '6b2ff18f'),
  ('Sushant Mishra', '92500ad5'),
  ('Vaibhav Sooryavanshi', '470f446b'),
  ('Vikalp Tiwari', '16e94e65'),
  ('Yash Raj Punja', '02dfebbe'),
  ('Yashasvi Jaiswal', '6c19c6e5'),
  ('Abhilash Shetty', '6b3fb8f8'),
  ('Abhishek Sharma', 'f29185a1'),
  ('Abishek Porel', 'ad3b6e95'),
  ('Aniket Verma', 'a3b0600d'),
  ('Bailapudi Yeswanth', '13343b2e'),
  ('Brydon Carse', 'cad40f5e'),
  ('Eshan Malinga', '5750bcb4'),
  ('Harsh Dubey', '25228673'),
  ('Heinrich Klaasen', '235c2bb6'),
  ('Ishan Kishan', '752f7486'),
  ('Khaleel Ahmed', 'a2f46292'),
  ('Krains Fuletra', '49c05e35'),
  ('Nathan Ellis', '9eb1455b'),
  ('Nitish Kumar Reddy', 'aad0c365'),
  ('Pat Cummins', 'ded9240e'),
  ('Praful Hinge', 'ece7b6b3'),
  ('R Smaran', 'c1e53c3f'),
  ('Rachin Ravindra', 'ba5e1069'),
  ('Ravi Singh', '548516a6'),
  ('Sakib Hussain', '280fff14'),
  ('Salil Arora', 'd7423da1'),
  ('Shai Hope', '1fc6ef83'),
  ('Shimron Hetmyer', '48a1d7b7'),
  ('Shivang Kumar', '7b44eb3e'),
  ('T Natarajan', 'ce794613')
) as v (name, cid) where p.name = v.name;

create table public.matches (
  id           int generated always as identity primary key,
  match_no     int  unique,
  stage        text,
  home         text not null references public.franchises (code),
  away         text not null references public.franchises (code),
  starts_at    timestamptz not null,
  venue        text,
  status       text not null default 'scheduled' check (status in ('scheduled', 'done', 'abandoned')),
  status_fixed boolean not null default false,   -- an admin decided it, so imports leave it alone
  cricsheet_id text unique,
  unlinked     jsonb not null default '[]',      -- players in the match we couldn't recognise
  imported_at  timestamptz,
  check (home <> away)
);
create index matches_by_start on public.matches (starts_at);

create table public.match_points (
  match_id  int not null references public.matches (id) on delete cascade,
  player_id int not null references public.players (id),
  points    int not null,
  breakdown jsonb not null default '{}',
  primary key (match_id, player_id)
);

-- Dream11's own final figure where ours differs. Kept apart so a new import can't overwrite it.
create table public.point_corrections (
  match_id   int not null references public.matches (id) on delete cascade,
  player_id  int not null references public.players (id),
  points     int not null check (points between -100 and 1000),
  actor      uuid not null references public.participants (id),
  created_at timestamptz not null default now(),
  primary key (match_id, player_id)
);

create table public.power_cards (
  id               int generated always as identity primary key,
  participant_id   uuid not null references public.participants (id),
  match_id         int  not null references public.matches (id),
  kind             text not null check (kind in ('surge', 'kill')),
  target_player_id int  references public.players (id),
  declared_at      timestamptz not null default clock_timestamp(),
  check ((kind = 'kill') = (target_player_id is not null))
);
create unique index one_surge_per_team_and_match on public.power_cards (participant_id, match_id) where kind = 'surge';
create unique index one_kill_per_player_and_match on public.power_cards (match_id, target_player_id) where kind = 'kill';

create table public.forecast (
  id        boolean primary key default true check (id),
  teams     jsonb not null,
  players   jsonb not null,
  loaded_at timestamptz not null default now()
);

-- No policies: these tables are only reached through the functions below.
alter table public.matches           enable row level security;
alter table public.match_points      enable row level security;
alter table public.point_corrections enable row level security;
alter table public.power_cards       enable row level security;
alter table public.forecast          enable row level security;
revoke all on public.matches, public.match_points, public.point_corrections, public.power_cards, public.forecast
  from anon, authenticated;

-- What counts --------------------------------------------------------------------

-- One row per player per finished match: who owned him when it started, and what the owner gets.
create view public._scored with (security_invoker = true) as
select m.id as match_id, m.starts_at, coalesce(c.player_id, mp.player_id) as player_id, o.participant_id,
       mp.points as calculated, coalesce(c.points, mp.points) as base, mp.breakdown,
       c.points is not null as corrected, k.id is not null as killed, s.id is not null as surged,
       case when k.id is not null then 0                                    -- Kill Switch beats Power Surge
            when s.id is not null then 2 * coalesce(c.points, mp.points)    -- negatives double too
            else coalesce(c.points, mp.points) end as points
from matches m
join (match_points mp full join point_corrections c using (match_id, player_id)) on match_id = m.id
left join ownerships o on o.player_id = coalesce(c.player_id, mp.player_id)
  and o.valid_from <= m.starts_at and (o.valid_to is null or o.valid_to > m.starts_at)
left join power_cards k on k.match_id = m.id and k.kind = 'kill' and k.target_player_id = coalesce(c.player_id, mp.player_id)
left join power_cards s on s.match_id = m.id and s.kind = 'surge' and s.participant_id = o.participant_id
where m.status = 'done';
revoke all on public._scored from anon, authenticated;

-- An abandoned match gives its cards back.
create function public._cards_left(p_participant uuid, p_kind text) returns int
language sql stable set search_path = public as $$
  select (case p_kind when 'surge' then s.surges_per_team else s.kills_per_team end
    - (select count(*) from power_cards c join matches m on m.id = c.match_id
       where c.participant_id = p_participant and c.kind = p_kind and m.status <> 'abandoned'))::int
  from game_settings s
$$;

create function public._power_locked(m public.matches) returns boolean
language sql stable set search_path = public as $$
  select m.status <> 'scheduled'
      or clock_timestamp() > m.starts_at - make_interval(mins => (select power_lock_minutes from game_settings))
$$;

-- Reading --------------------------------------------------------------------

create function public.leaderboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me   participants := _me();
  last date := (select max((starts_at at time zone 'Asia/Kolkata')::date) from matches where status = 'done');
begin
  return jsonb_build_object(
    'matches_done', (select count(*) from matches where status = 'done'),
    'last_day', last,
    'rows', (
      select jsonb_agg(jsonb_build_object(
        'participant_id', p.id, 'points', coalesce(t.points, 0), 'last_day_points', coalesce(t.last_points, 0),
        'surges_left', _cards_left(p.id, 'surge'), 'kills_left', _cards_left(p.id, 'kill'))
        order by coalesce(t.points, 0) desc, p.franchise_code)
      from participants p
      left join (select participant_id, sum(points) as points,
                        sum(points) filter (where (starts_at at time zone 'Asia/Kolkata')::date = last) as last_points
                 from _scored group by participant_id) t on t.participant_id = p.id));
end $$;

-- A team's players with what each has earned for it, including players it has since traded away.
create function public.team_points(p_participant uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object('player_id', pl.id, 'name', pl.name, 'ipl_team', pl.ipl_team,
             'matches', coalesce(t.n, 0), 'points', coalesce(t.points, 0), 'owned', o.id is not null)
             order by coalesce(t.points, 0) desc, pl.name), '[]')
    from (select player_id, count(*) n, sum(points) points from _scored where participant_id = p_participant group by player_id) t
    full join (select * from ownerships where participant_id = p_participant and valid_to is null) o using (player_id)
    join players pl on pl.id = player_id);
end $$;

create function public.match_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'match_no', m.match_no, 'stage', m.stage, 'home', m.home, 'away', m.away,
      'starts_at', m.starts_at, 'venue', m.venue, 'status', m.status, 'locked', _power_locked(m),
      'unlinked', case when me.is_admin then m.unlinked else '[]' end,
      'cards', (select coalesce(jsonb_agg(jsonb_build_object('participant_id', c.participant_id, 'kind', c.kind, 'target', pl.name)
                                          order by c.id), '[]')
                from power_cards c left join players pl on pl.id = c.target_player_id where c.match_id = m.id),
      'totals', (select coalesce(jsonb_object_agg(x.participant_id, x.points), '{}')
                 from (select participant_id, sum(points) points from _scored
                       where match_id = m.id and participant_id is not null group by participant_id) x))
      order by m.starts_at, m.id), '[]')
    from matches m);
end $$;

-- Everyone from the two IPL teams (before the match) or everyone who played (after it).
create function public.match_detail(p_match_id int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me participants := _me();
  m  matches;
begin
  select * into m from matches where id = p_match_id;
  if not found then raise exception 'no_such_match'; end if;
  if m.status = 'done' then
    return (select coalesce(jsonb_agg(jsonb_build_object('player_id', pl.id, 'name', pl.name, 'ipl_team', pl.ipl_team,
              'owner_id', s.participant_id, 'base', s.base, 'calculated', s.calculated, 'breakdown', s.breakdown,
              'corrected', s.corrected, 'killed', s.killed, 'surged', s.surged, 'points', s.points)
              order by s.points desc, pl.name), '[]')
            from _scored s join players pl on pl.id = s.player_id where s.match_id = m.id);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('player_id', pl.id, 'name', pl.name, 'ipl_team', pl.ipl_team,
            'owner_id', o.participant_id,
            'killed', exists (select 1 from power_cards c where c.match_id = m.id and c.target_player_id = pl.id))
            order by pl.name), '[]')
          from players pl join ownerships o on o.player_id = pl.id and o.valid_to is null
          where pl.ipl_team in (m.home, m.away));
end $$;

-- Everyone sees the team forecast; only the main admin gets the players.
create function public.forecast_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (select jsonb_build_object('teams', f.teams,
            'players', case when me.franchise_code = (_settings()).main_admin_code then f.players end)
          from forecast f);
end $$;

-- Acting --------------------------------------------------------------------

create function public.declare_power(p_match_id int, p_kind text, p_target int default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  me participants := _me();
  m  matches;
  t  players;
  owner uuid;
begin
  if p_kind is null or p_kind not in ('surge', 'kill') then raise exception 'invalid_card'; end if;
  if (_settings()).phase not in ('season', 'trade_window') then raise exception 'season_not_started'; end if;
  -- One declaration at a time per match, so "first valid one wins" is exact, and per team, so nobody overspends.
  select * into m from matches where id = p_match_id for update;
  if not found then raise exception 'no_such_match'; end if;
  perform 1 from participants where id = me.id for update;
  if _power_locked(m) then raise exception 'too_late'; end if;
  if _cards_left(me.id, p_kind) <= 0 then raise exception 'none_left'; end if;

  if p_kind = 'surge' then
    if exists (select 1 from power_cards where participant_id = me.id and match_id = m.id and kind = 'surge') then
      raise exception 'already_declared';
    end if;
    p_target := null;
  else
    select * into t from players where id = p_target;
    if not found or t.ipl_team not in (m.home, m.away) then raise exception 'not_in_this_match'; end if;
    select participant_id into owner from ownerships where player_id = t.id and valid_to is null;
    if owner is null then raise exception 'nobody_owns_him'; end if;
    if owner = me.id then raise exception 'own_player'; end if;
    if exists (select 1 from power_cards where match_id = m.id and kind = 'kill' and target_player_id = t.id) then
      raise exception 'already_targeted';
    end if;
  end if;

  insert into power_cards (participant_id, match_id, kind, target_player_id) values (me.id, m.id, p_kind, p_target);
  -- The rulebook wants declarations made in front of the group.
  insert into chat_messages (participant_id, body) values (me.id,
    case p_kind when 'surge' then 'Power Surge for ' || m.home || ' v ' || m.away
                else 'Kill Switch on ' || t.name || ' for ' || m.home || ' v ' || m.away end);
end $$;

-- Admin --------------------------------------------------------------------

create function public.admin_load_fixtures(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  r record;
  old matches;
  n int := 0;
begin
  for r in select (x ->> 'match_no')::int as match_no, x ->> 'home' as home, x ->> 'away' as away,
                  (x ->> 'starts_at')::timestamptz as starts_at, nullif(x ->> 'venue', '') as venue, nullif(x ->> 'stage', '') as stage
           from jsonb_array_elements(p_rows) x loop
    if r.match_no is null or r.starts_at is null or r.home is null or r.away is null or r.home = r.away
       or (select count(*) from franchises where code in (r.home, r.away)) <> 2 then
      raise exception 'invalid_row';
    end if;
    select * into old from matches where match_no = r.match_no for update;
    if found then
      if old.status <> 'scheduled' then continue; end if;  -- never rewrite a match that has happened
      if (old.home, old.away) is distinct from (r.home, r.away) and exists (select 1 from power_cards where match_id = old.id) then
        raise exception 'has_power_cards' using detail = r.match_no::text;
      end if;
      update matches set home = r.home, away = r.away, starts_at = r.starts_at, venue = r.venue, stage = r.stage where id = old.id;
    else
      insert into matches (match_no, home, away, starts_at, venue, stage)
      values (r.match_no, r.home, r.away, r.starts_at, r.venue, r.stage);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Officially abandoned, or not after all. Gives Power Surges and Kill Switches back, or takes them again.
create function public.admin_set_abandoned(p_match_id int, p_abandoned boolean) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  update matches m set status_fixed = p_abandoned,
    status = case when p_abandoned then 'abandoned'
                  when exists (select 1 from match_points where match_id = m.id) then 'done' else 'scheduled' end
  where id = p_match_id;
  if not found then raise exception 'no_such_match'; end if;
end $$;

-- Sets Dream11's final figure for a player, or removes the correction when p_points is null.
create function public.admin_correct_points(p_match_id int, p_player_id int, p_points int) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if not exists (select 1 from matches where id = p_match_id and status = 'done') then raise exception 'match_not_done'; end if;
  if p_points is null then
    delete from point_corrections where match_id = p_match_id and player_id = p_player_id;
  else
    insert into point_corrections (match_id, player_id, points, actor) values (p_match_id, p_player_id, p_points, admin.id)
    on conflict (match_id, player_id) do update set points = excluded.points, actor = excluded.actor, created_at = now();
  end if;
end $$;

-- Tells us who an unrecognised Cricsheet player is. The next import fills in his points.
create function public.admin_link_player(p_cricsheet_id text, p_player_id int) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if exists (select 1 from players where id = p_player_id and cricsheet_id is not null) then raise exception 'already_linked'; end if;
  update players set cricsheet_id = p_cricsheet_id where id = p_player_id;
  if not found then raise exception 'no_such_player'; end if;
end $$;

create function public.admin_load_forecast(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me participants := _me();
begin
  if me.franchise_code <> (_settings()).main_admin_code then raise exception 'main_admin_only'; end if;
  if jsonb_typeof(p -> 'teams') is distinct from 'array' or jsonb_typeof(p -> 'players') is distinct from 'array' then
    raise exception 'invalid_forecast';
  end if;
  insert into forecast (id, teams, players) values (true, p -> 'teams', p -> 'players')
  on conflict (id) do update set teams = excluded.teams, players = excluded.players, loaded_at = now();
end $$;

-- Import (run by the scores job with the database owner's login, never from the app) ---------------------

-- p: [{cricsheet_id, date, match_no, stage, teams: [code, code], abandoned, players: [{player_id, points, breakdown}], unlinked}]
-- Safe to repeat: a match's points are replaced each time.
create function public._import_matches(p jsonb) returns int
language plpgsql set search_path = public as $$
declare
  r   jsonb;
  mid int;
  day date;
  a text; b text;
  n int := 0;
begin
  for r in select * from jsonb_array_elements(p) loop
    day := (r ->> 'date')::date;
    a := r -> 'teams' ->> 0;
    b := r -> 'teams' ->> 1;
    select id into mid from matches where cricsheet_id = r ->> 'cricsheet_id';
    if mid is null then
      -- The same two teams, nearest to that day; within a week, so a rescheduled match is still found.
      select id into mid from matches
      where cricsheet_id is null and least(home, away) = least(a, b) and greatest(home, away) = greatest(a, b)
        and abs((starts_at at time zone 'Asia/Kolkata')::date - day) <= 7
      order by abs((starts_at at time zone 'Asia/Kolkata')::date - day), starts_at limit 1;
    end if;
    if mid is null then
      insert into matches (home, away, starts_at, stage, match_no)
      values (a, b, (day + time '19:30') at time zone 'Asia/Kolkata', r ->> 'stage',
              case when not exists (select 1 from matches where match_no = (r ->> 'match_no')::int) then (r ->> 'match_no')::int end)
      returning id into mid;
    end if;
    update matches set
      cricsheet_id = r ->> 'cricsheet_id',
      status = case when status_fixed then status when (r ->> 'abandoned')::boolean then 'abandoned' else 'done' end,
      -- Played on another day than planned: ownership goes by the real day.
      starts_at = (day + (starts_at at time zone 'Asia/Kolkata')::time) at time zone 'Asia/Kolkata',
      unlinked = coalesce(r -> 'unlinked', '[]'),
      imported_at = now()
    where id = mid;
    delete from match_points where match_id = mid;
    insert into match_points (match_id, player_id, points, breakdown)
    select mid, (x ->> 'player_id')::int, (x ->> 'points')::int, coalesce(x -> 'breakdown', '{}')
    from jsonb_array_elements(r -> 'players') x;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Main-auction squads own their players from before the season. Without this, loading the result again
-- after the first match would lose that match's points.
create or replace function public.admin_load_results(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  s     game_settings := _settings();
  r     record;
  bad   text;
  season_start constant timestamptz := '2026-12-01 00:00+05:30';
begin
  -- Loading again corrects mistakes, but must never wipe a season that is under way.
  if exists (select 1 from ownerships where valid_to is not null or acquired_via in ('trade', 'replacement')) then
    raise exception 'season_started';
  end if;

  create temporary table result_rows on commit drop as
  select (x ->> 'player_id')::int as player_id, x ->> 'team' as team, (x ->> 'price_lakh')::int as price_lakh,
         coalesce(nullif(x ->> 'via', ''), 'auction')::acquisition as via, p.id as participant_id, pl.is_overseas
  from jsonb_array_elements(p_rows) x
  left join participants p on p.franchise_code = x ->> 'team'
  left join players pl on pl.id = (x ->> 'player_id')::int;

  if not exists (select 1 from result_rows) then raise exception 'no_rows'; end if;
  if exists (select 1 from result_rows where participant_id is null or is_overseas is null
             or price_lakh is null or price_lakh < 0 or via not in ('retained', 'marquee', 'auction', 'rtm')) then
    raise exception 'invalid_row';
  end if;
  if exists (select 1 from result_rows group by player_id having count(*) > 1) then raise exception 'player_twice'; end if;
  select team into bad from result_rows group by team having sum(price_lakh) > s.starting_purse_lakh limit 1;
  if found then raise exception 'over_purse' using detail = bad; end if;
  select team into bad from result_rows group by team
  having count(*) > s.max_squad or count(*) filter (where is_overseas) > s.max_overseas limit 1;
  if found then raise exception 'squad_limits' using detail = bad; end if;

  -- Clears any practice auction along with an earlier version of the result.
  delete from auction_sets where true;
  delete from ownerships where true;
  delete from purse_ledger where true;
  update participants set purse_lakh = s.starting_purse_lakh, rtm_cards = 0 where true;

  for r in select * from result_rows loop
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
    values (r.player_id, r.participant_id, r.price_lakh, r.via, season_start);
    perform _apply_purse(r.participant_id, -r.price_lakh, 'main auction result', r.player_id);
  end loop;
  update game_settings set phase = 'season' where id;
  drop table result_rows;
  return jsonb_array_length(p_rows);
end $$;
update public.ownerships set valid_from = '2026-12-01 00:00+05:30' where valid_to is null and valid_from > '2026-12-01 00:00+05:30';

revoke execute on function
  public._cards_left(uuid, text), public._power_locked(public.matches), public._import_matches(jsonb),
  public.leaderboard(), public.team_points(uuid), public.match_list(), public.match_detail(int), public.forecast_view(),
  public.declare_power(int, text, int), public.admin_load_fixtures(jsonb), public.admin_set_abandoned(int, boolean),
  public.admin_correct_points(int, int, int), public.admin_link_player(text, int), public.admin_load_forecast(jsonb)
from public, anon, authenticated;
grant execute on function
  public.leaderboard(), public.team_points(uuid), public.match_list(), public.match_detail(int), public.forecast_view(),
  public.declare_power(int, text, int), public.admin_load_fixtures(jsonb), public.admin_set_abandoned(int, boolean),
  public.admin_correct_points(int, int, int), public.admin_link_player(text, int), public.admin_load_forecast(jsonb)
to authenticated;
