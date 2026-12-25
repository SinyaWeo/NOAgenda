import { MigrationInterface, QueryRunner } from "typeorm";

/** API tokens: a password reset suspends them (they do nothing, not even read) until their owner resumes them. */
export class SuspendedApiTokens1799000000000 implements MigrationInterface {
    name = 'SuspendedApiTokens1799000000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`suspendedAt\` datetime NULL`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        // The older version does not know them as stopped: they would work again.
        await queryRunner.query(`DELETE FROM \`api_tokens\` WHERE \`suspendedAt\` IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`suspendedAt\``);
    }
}
