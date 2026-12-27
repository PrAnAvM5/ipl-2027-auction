import { Face } from "./Sticker";
import styles from "./heroes.module.css";

/** Three made-up cricketers, for the first thing people see. */
export function Heroes() {
  return (
    <div className={styles.heroes} role="img" aria-label="Three drawn cricketers">
      <Face cut name="First" role="Bowler" code="RCB" />
      <Face cut name="Second" role="Batter" code="CSK" />
      <Face cut name="Third" role="All-rounder" code="KKR" />
    </div>
  );
}
