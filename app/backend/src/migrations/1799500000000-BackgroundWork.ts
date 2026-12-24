import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Webhooks: since when one fails, and when deliveries were dropped. Reminders: missed while the task was in the trash or
 * archived. Channels that take every kind of notification also take the new one about a webhook switched off.
 * Subscriptions never did anything and their API is gone; the empty table stays for one release, because the
 * previous version, to which a failed deploy goes back, still deletes from it.
 */
export class BackgroundWork1799500000000 implements MigrationInterface {
    name = 'BackgroundWork1799500000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`webhook\` ADD \`failingSince\` datetime NULL, ADD \`droppedAt\` datetime NULL`);
        await queryRunner.query(`ALTER TABLE \`task_reminders\` ADD \`missed\` tinyint NOT NULL DEFAULT 0`);
        await queryRunner.query(`UPDATE \`user_plugin_settings\` SET \`types\` = CONCAT(\`types\`, ',webhook_disabled') WHERE \`types\` LIKE '%token_paused%' AND \`types\` LIKE '%approval_requested%' AND \`types\` NOT LIKE '%webhook_disabled%'`);
        await queryRunner.query(`DELETE FROM \`subscriptions\``);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE \`user_plugin_settings\` SET \`types\` = REPLACE(\`types\`, ',webhook_disabled', '')`);
        await queryRunner.query(`ALTER TABLE \`task_reminders\` DROP COLUMN \`missed\``);
        await queryRunner.query(`ALTER TABLE \`webhook\` DROP COLUMN \`droppedAt\`, DROP COLUMN \`failingSince\``);
    }
}
