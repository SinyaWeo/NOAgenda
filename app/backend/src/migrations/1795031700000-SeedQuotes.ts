import { MigrationInterface, QueryRunner } from "typeorm";
import { DEFAULT_QUOTES } from "../modules/quotes/default-quotes";

/** Only inserted into an empty table so admin-managed quotes are never touched. */
export class SeedQuotes1795031700000 implements MigrationInterface {
    name = 'SeedQuotes1795031700000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const [{ count }] = await queryRunner.query('SELECT COUNT(*) AS count FROM `quotes`');
        if (Number(count) > 0) return;
        const placeholders = DEFAULT_QUOTES.map(() => '(?)').join(', ');
        await queryRunner.query(`INSERT INTO \`quotes\` (\`text\`) VALUES ${placeholders}`, DEFAULT_QUOTES);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        const placeholders = DEFAULT_QUOTES.map(() => '?').join(', ');
        await queryRunner.query(`DELETE FROM \`quotes\` WHERE \`text\` IN (${placeholders})`, DEFAULT_QUOTES);
    }
}
