import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Notification channels: when messages were left out because too many were waiting. Channels that take every kind of
 * notification also take the two new ones (added to a team, an account that could not be deleted).
 */
export class ChannelNews1800100000000 implements MigrationInterface {
    name = 'ChannelNews1800100000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`user_plugin_settings\` ADD \`droppedAt\` datetime NULL`);
        for (const type of ['team_added', 'deletion_stopped']) {
            await queryRunner.query(`UPDATE \`user_plugin_settings\` SET \`types\` = CONCAT(\`types\`, ',${type}') WHERE \`types\` LIKE '%token_paused%' AND \`types\` LIKE '%approval_requested%' AND \`types\` LIKE '%webhook_disabled%' AND \`types\` NOT LIKE '%${type}%'`);
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        for (const type of ['team_added', 'deletion_stopped']) {
            await queryRunner.query(`UPDATE \`user_plugin_settings\` SET \`types\` = REPLACE(\`types\`, ',${type}', '')`);
        }
        await queryRunner.query(`ALTER TABLE \`user_plugin_settings\` DROP COLUMN \`droppedAt\``);
    }
}
