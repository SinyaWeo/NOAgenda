import { MigrationInterface, QueryRunner } from "typeorm";

/** Until when a new account waits for its address to be confirmed. Accounts from before have none and are never deleted for it. */
export class UserConfirmBy1800000000000 implements MigrationInterface {
    name = 'UserConfirmBy1800000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`users\` ADD \`confirmBy\` datetime NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`users\` DROP COLUMN \`confirmBy\``);
    }
}
