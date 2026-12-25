import { MigrationInterface, QueryRunner } from "typeorm";

/** Signing out and renewing a session look a session up by its previous token: without an index that locks them all. */
export class SessionPrevTokenIndex1800300000000 implements MigrationInterface {
    name = 'SessionPrevTokenIndex1800300000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE INDEX \`IDX_user_sessions_prevTokenHash\` ON \`user_sessions\` (\`prevTokenHash\`)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX \`IDX_user_sessions_prevTokenHash\` ON \`user_sessions\``);
    }
}
