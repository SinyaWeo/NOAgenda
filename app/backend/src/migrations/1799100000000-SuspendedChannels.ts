import { MigrationInterface, QueryRunner } from "typeorm";

/** Calendar links, webhooks and notification channels: when a password reset stopped them (until switched on again). */
export class SuspendedChannels1799100000000 implements MigrationInterface {
    name = 'SuspendedChannels1799100000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`calendar_feeds\` ADD \`suspendedAt\` datetime NULL`);
        await queryRunner.query(`ALTER TABLE \`webhook\` ADD \`suspendedAt\` datetime NULL`);
        await queryRunner.query(`ALTER TABLE \`user_plugin_settings\` ADD \`suspendedAt\` datetime NULL`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        // The older version knows no stopped calendar link: it would work again, so it is removed instead.
        await queryRunner.query(`DELETE FROM \`calendar_feeds\` WHERE \`suspendedAt\` IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE \`user_plugin_settings\` DROP COLUMN \`suspendedAt\``);
        await queryRunner.query(`ALTER TABLE \`webhook\` DROP COLUMN \`suspendedAt\``);
        await queryRunner.query(`ALTER TABLE \`calendar_feeds\` DROP COLUMN \`suspendedAt\``);
    }
}
