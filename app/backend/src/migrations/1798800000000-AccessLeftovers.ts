import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A project's history also shows tasks moved out of it (`activities.fromProjectId`), and a project webhook knows who
 * set it up (`webhook.createdBy`), so it stops when they no longer manage the project. Existing webhooks have no
 * author (NULL) and keep working.
 */
export class AccessLeftovers1798800000000 implements MigrationInterface {
    name = 'AccessLeftovers1798800000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`activities\` ADD \`fromProjectId\` int NULL`);
        await queryRunner.query(`CREATE INDEX \`IDX_activities_fromProject\` ON \`activities\` (\`fromProjectId\`, \`id\`)`);
        await queryRunner.query(`ALTER TABLE \`webhook\` ADD \`createdBy\` int NULL`);
        await queryRunner.query(`CREATE INDEX \`IDX_webhook_createdBy\` ON \`webhook\` (\`createdBy\`)`);
        await queryRunner.query(`ALTER TABLE \`webhook\` ADD CONSTRAINT \`FK_webhook_createdBy\` FOREIGN KEY (\`createdBy\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`webhook\` DROP FOREIGN KEY \`FK_webhook_createdBy\``);
        await queryRunner.query(`DROP INDEX \`IDX_webhook_createdBy\` ON \`webhook\``);
        await queryRunner.query(`ALTER TABLE \`webhook\` DROP COLUMN \`createdBy\``);
        await queryRunner.query(`DROP INDEX \`IDX_activities_fromProject\` ON \`activities\``);
        await queryRunner.query(`ALTER TABLE \`activities\` DROP COLUMN \`fromProjectId\``);
    }
}
