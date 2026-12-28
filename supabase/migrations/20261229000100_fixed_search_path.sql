-- Five small helpers were the only functions without a fixed search path. What they answer stays the same.
alter function public._auction_chat_since() set search_path = public;
alter function public._half_hours(interval) set search_path = public;
alter function public._next_monday() set search_path = public;
alter function public._trade_status(public.trades) set search_path = public;
alter function public.retention_cost_lakh(integer, integer) set search_path = public;
