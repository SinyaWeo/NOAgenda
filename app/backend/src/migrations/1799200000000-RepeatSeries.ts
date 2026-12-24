import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Repeating tasks keep the zone they are counted in and the wall clock they started from; completions keep whether they
 * were in time. Existing series take their creator's zone. Their original day was never stored, so one that has
 * already slipped (31st -> 28th) goes on from its current date.
 */
export class RepeatSeries1799200000000 implements MigrationInterface {
    name = 'RepeatSeries1799200000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`nodes\` ADD \`repeatZone\` varchar(64) NULL`);
        await queryRunner.query(`ALTER TABLE \`nodes\` ADD \`repeatAnchor\` varchar(16) NULL`);
        await queryRunner.query(`ALTER TABLE \`task_completions\` ADD \`onTime\` tinyint NULL`);
        // `updatedAt` is set to itself so it does not move.
        await queryRunner.query(`UPDATE \`nodes\` n JOIN \`users\` u ON u.id = n.createdBy
            SET n.repeatZone = LEFT(u.timezone, 64), n.updatedAt = n.updatedAt
            WHERE n.repeatAfter > 0 AND u.timezone IS NOT NULL AND u.timezone <> ''`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`task_completions\` DROP COLUMN \`onTime\``);
        await queryRunner.query(`ALTER TABLE \`nodes\` DROP COLUMN \`repeatAnchor\``);
        await queryRunner.query(`ALTER TABLE \`nodes\` DROP COLUMN \`repeatZone\``);
    }
}
