import { MigrationInterface, QueryRunner } from "typeorm";

/** An idea shared with a team its author has left stayed readable there. Leaving ends it now; this does it for the past. */
export class UnshareIdeasOfFormerMembers1799900000000 implements MigrationInterface {
    name = 'UnshareIdeasOfFormerMembers1799900000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE it FROM \`idea_teams\` it JOIN \`nodes\` i ON i.id = it.ideaId WHERE NOT EXISTS (SELECT 1 FROM \`team_members\` tm WHERE tm.teamId = it.teamId AND tm.userId = i.createdBy)`);
    }

    /** Nothing to put back: who had shared what with a team they left is not kept. */
    public async down(): Promise<void> {}
}
