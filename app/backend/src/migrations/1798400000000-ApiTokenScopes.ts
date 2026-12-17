import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * API tokens get four scopes (read, add, write, delete). `write` used to include archiving and deleting, so tokens
 * made before become `delete` and keep the rights they have.
 */
export class ApiTokenScopes1798400000000 implements MigrationInterface {
    name = 'ApiTokenScopes1798400000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE \`api_tokens\` SET \`scope\` = 'delete', \`updatedAt\` = \`updatedAt\` WHERE \`scope\` = 'write'`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` CHANGE \`scope\` \`scope\` varchar(10) NOT NULL DEFAULT 'read'`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`api_tokens\` CHANGE \`scope\` \`scope\` varchar(10) NOT NULL DEFAULT 'write'`);
        // Never more than a token had: the old \`write\` also deletes, so the scopes below \`delete\` fall back to \`read\`.
        await queryRunner.query(`UPDATE \`api_tokens\` SET \`scope\` = 'read', \`updatedAt\` = \`updatedAt\` WHERE \`scope\` IN ('add', 'write')`);
        await queryRunner.query(`UPDATE \`api_tokens\` SET \`scope\` = 'write', \`updatedAt\` = \`updatedAt\` WHERE \`scope\` = 'delete'`);
    }
}
