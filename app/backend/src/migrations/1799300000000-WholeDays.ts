import { MigrationInterface, QueryRunner } from "typeorm";
import { fromZoned, safeTimeZone, toZoned, type Zoned } from "../common/zoned-time";

type Row = { id: number; zone: string | null } & Record<string, Date | string | number | null>;

const BATCH = 1000;
const NOON = { hour: 12, minute: 0, second: 0, ms: 0 };
const isNoon = (z: Zoned) => z.hour === 12 && z.minute === 0 && z.second === 0;
const noonUtc = (z: Zoned) => new Date(Date.UTC(z.year, z.month - 1, z.day, 12));

/**
 * A date without a time of day used to be noon in the zone of whoever set it, so far east or west of there it was
 * another day. It is now noon UTC of its day and read in UTC, the same day for everybody. Who set a date was not kept:
 * it is the zone of the repeating series, of the project's owner or the task's creator, or else of any other user in
 * which that instant is noon. Completions also keep whether their due date had a time, and those from before `onTime`
 * was kept get it from the old due date (in time = within 12 hours of that noon, as it was worked out until now).
 */
export class WholeDays1799300000000 implements MigrationInterface {
    name = 'WholeDays1799300000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // The dates first, all in the migration's transaction (changing a table ends it): never half of them converted.
        await queryRunner.query(`UPDATE \`task_completions\` SET updatedAt = updatedAt,
            onTime = COALESCE(onTime, dueDate IS NULL OR completedAt <= dueDate + INTERVAL 12 HOUR)`);
        const users: { timezone: string | null }[] = await queryRunner.query('SELECT DISTINCT timezone FROM users');
        const zones = [...new Set(users.map((u) => safeTimeZone(u.timezone)))];
        await this.convert(queryRunner, (date, zone) => {
            const day = [zone, ...zones].map((z) => toZoned(date, z)).find(isNoon);
            return noonUtc(day ?? toZoned(date, zone));
        });
        await queryRunner.query(`ALTER TABLE \`task_completions\` ADD \`dueHasTime\` tinyint NOT NULL DEFAULT 0`);
        await queryRunner.query(`UPDATE \`task_completions\` c JOIN \`nodes\` n ON n.id = c.nodeId
            SET c.dueHasTime = n.dueHasTime, c.updatedAt = c.updatedAt WHERE c.dueDate IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await this.convert(queryRunner, (date, zone) => fromZoned({ ...toZoned(date, 'UTC'), ...NOON }, zone));
        await queryRunner.query(`ALTER TABLE \`task_completions\` DROP COLUMN \`dueHasTime\``);
    }

    /** Every date without a time of day, those in the trash included; `updatedAt` is set to itself so it does not move. */
    private async convert(q: QueryRunner, to: (date: Date, zone: string) => Date): Promise<void> {
        await this.each(q, 'nodes', { dueDate: 'dueHasTime', startDate: 'startHasTime', repeatUntil: null }, to,
            `SELECT r.id, r.dueDate, r.dueHasTime, r.startDate, r.startHasTime, r.repeatUntil,
                    COALESCE(IF(r.repeatAfter > 0, r.repeatZone, NULL), u.timezone) AS zone
               FROM nodes r LEFT JOIN users u ON u.id = IF(r.type = 'project', COALESCE(r.ownerId, r.createdBy), r.createdBy)
              WHERE r.id > ? AND (r.dueDate IS NOT NULL OR r.startDate IS NOT NULL OR r.repeatUntil IS NOT NULL)`);
        await this.each(q, 'task_completions', { dueDate: 'dueHasTime' }, to,
            `SELECT r.id, r.dueDate, n.dueHasTime, COALESCE(n.repeatZone, u.timezone) AS zone
               FROM task_completions r JOIN nodes n ON n.id = r.nodeId LEFT JOIN users u ON u.id = n.createdBy
              WHERE r.id > ? AND r.dueDate IS NOT NULL`);
    }

    /** `columns`: each date column and the one that says it has a time (null: it never has). */
    private async each(
        q: QueryRunner, table: string, columns: Record<string, string | null>, to: (date: Date, zone: string) => Date, select: string,
    ): Promise<void> {
        for (let after = 0; ;) {
            const rows: Row[] = await q.query(`${select} ORDER BY r.id LIMIT ${BATCH}`, [after]);
            if (!rows.length) return;
            after = Number(rows[rows.length - 1].id);
            for (const row of rows) {
                const set: [string, Date][] = [];
                for (const [column, flag] of Object.entries(columns)) {
                    const value = row[column];
                    if (!value || (flag && Number(row[flag]))) continue;
                    const old = new Date(value);
                    const day = to(old, safeTimeZone(row.zone));
                    if (day.getTime() !== old.getTime()) set.push([column, day]);
                }
                if (!set.length) continue;
                const list = set.map(([column]) => `\`${column}\` = ?`).join(', ');
                await q.query(`UPDATE \`${table}\` SET ${list}, updatedAt = updatedAt WHERE id = ?`, [...set.map(([, d]) => d), row.id]);
            }
        }
    }
}
