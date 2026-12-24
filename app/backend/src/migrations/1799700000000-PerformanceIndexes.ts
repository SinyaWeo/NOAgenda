import { MigrationInterface, QueryRunner } from "typeorm";

/** Deleting an account, the data export and the clean-up of read notifications read these tables from end to end. */
export class PerformanceIndexes1799700000000 implements MigrationInterface {
    name = 'PerformanceIndexes1799700000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE INDEX \`IDX_activities_action\` ON \`activities\` (\`action\`)`);
        await queryRunner.query(`CREATE INDEX \`IDX_node_revisions_actor\` ON \`node_revisions\` (\`actorId\`, \`id\`)`);
        await queryRunner.query(`CREATE INDEX \`IDX_notifications_read_updatedAt\` ON \`notifications\` (\`read\`, \`updatedAt\`)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX \`IDX_notifications_read_updatedAt\` ON \`notifications\``);
        await queryRunner.query(`DROP INDEX \`IDX_node_revisions_actor\` ON \`node_revisions\``);
        await queryRunner.query(`DROP INDEX \`IDX_activities_action\` ON \`activities\``);
    }
}
