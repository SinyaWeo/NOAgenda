import { MigrationInterface, QueryRunner } from "typeorm";

/** At least one character that can be seen, as `VISIBLE` in common/visible-name.ts. */
const VISIBLE = String.raw`[^\\s\\p{Cc}\\p{Cf}\\p{Z}]`;

/**
 * Rows from before two of today's rules:
 *
 * - A channel saved while there were only six kinds of notification, all of them chosen, takes every kind. The
 *   migrations that brought new kinds gave them only to channels which already had the ones of 2026-12-22, and
 *   nothing ever added those. Whoever left out one of the six keeps their choice.
 * - A task or project whose name cannot be seen (only spaces or invisible characters) gets one, in the language of
 *   its owner. Those in the trash too: they can come back.
 *
 * down() changes nothing: the earlier version passes over kinds it does not know, and which rows had none is not kept.
 */
export class OldRowsNewRules1800200000000 implements MigrationInterface {
    name = 'OldRowsNewRules1800200000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const has = (type: string) => `FIND_IN_SET('${type}', \`types\`) > 0`;
        const first = ['task_assigned', 'task_comment', 'task_reminder', 'project_added', 'project_transferred', 'project_transferred_away'];
        const later = ['token_paused', 'approval_requested', 'webhook_disabled', 'team_added', 'deletion_stopped'];
        await queryRunner.query(`UPDATE \`user_plugin_settings\` SET \`types\` = '${[...first, ...later].join(',')}', \`updatedAt\` = \`updatedAt\`
            WHERE ${first.map(has).join(' AND ')} AND NOT (${later.map(has).join(' OR ')})`);

        for (const [type, column, person] of [['task', 'title', 'n.`createdBy`'], ['project', 'name', 'COALESCE(n.`ownerId`, n.`createdBy`)']]) {
            await queryRunner.query(`UPDATE \`nodes\` n LEFT JOIN \`users\` u ON u.\`id\` = ${person}
                SET n.\`${column}\` = IF(u.\`language\` = 'cs', 'Bez názvu', 'Untitled'), n.\`updatedAt\` = n.\`updatedAt\`
                WHERE n.\`type\` = '${type}' AND COALESCE(n.\`${column}\`, '') NOT REGEXP '${VISIBLE}'`);
        }
    }

    public async down(): Promise<void> {}
}
