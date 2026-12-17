import { MigrationInterface, QueryRunner } from "typeorm";

/** The name of the API token a change was made with (an AI agent or a script); null: made by the person in the app. */
export class ActivityApiToken1798300000000 implements MigrationInterface {
    name = 'ActivityApiToken1798300000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`activities\` ADD \`apiTokenName\` varchar(255) NULL`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`activities\` DROP COLUMN \`apiTokenName\``);
    }
}
