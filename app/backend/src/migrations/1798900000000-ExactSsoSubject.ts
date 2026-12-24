import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `user_identities.subject` is compared exactly (OpenID Connect: `sub` is case-sensitive). The default collation
 * ignored case, accents, trailing spaces and invisible characters, so one person's sign-in could match another's.
 */
export class ExactSsoSubject1798900000000 implements MigrationInterface {
    name = 'ExactSsoSubject1798900000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`user_identities\` MODIFY \`subject\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NOT NULL`);
    }
    // Fails if two identities differ only in what the old collation ignored: unlink one of them first.
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`user_identities\` MODIFY \`subject\` varchar(255) NOT NULL`);
    }
}
