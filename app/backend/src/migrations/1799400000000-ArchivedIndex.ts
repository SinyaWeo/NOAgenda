import { MigrationInterface, QueryRunner } from "typeorm";

/** Every list looks for the archived nodes first; without an index that reads the whole table. */
export class ArchivedIndex1799400000000 implements MigrationInterface {
    name = 'ArchivedIndex1799400000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE INDEX \`IDX_nodes_isArchived\` ON \`nodes\` (\`isArchived\`)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX \`IDX_nodes_isArchived\` ON \`nodes\``);
    }
}
