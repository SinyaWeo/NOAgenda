import { MigrationInterface, QueryRunner } from "typeorm";

/** Built-in labels: shared rows (createdBy NULL) identified by a stable key; rows are upserted on startup. */
export class BuiltinLabels1797500000000 implements MigrationInterface {
    name = 'BuiltinLabels1797500000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`labels\` ADD \`builtinKey\` varchar(32) NULL`);
        await queryRunner.query(`CREATE UNIQUE INDEX \`UQ_labels_builtinKey\` ON \`labels\` (\`builtinKey\`)`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM \`labels\` WHERE \`builtinKey\` IS NOT NULL`);
        await queryRunner.query(`DROP INDEX \`UQ_labels_builtinKey\` ON \`labels\``);
        await queryRunner.query(`ALTER TABLE \`labels\` DROP COLUMN \`builtinKey\``);
    }
}
