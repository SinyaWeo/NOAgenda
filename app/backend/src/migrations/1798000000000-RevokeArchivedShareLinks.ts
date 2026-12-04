import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Archived items are never public: remove every public share link on an archived node or on anything below one.
 * From now on archiving revokes them itself (ShareLinkService). Removed links cannot be brought back.
 */
export class RevokeArchivedShareLinks1798000000000 implements MigrationInterface {
    name = 'RevokeArchivedShareLinks1798000000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM \`share_links\` WHERE \`nodeId\` IN (
            WITH RECURSIVE arch (id) AS (
                SELECT a.id FROM \`nodes\` a WHERE a.isArchived = 1
                UNION
                SELECT c.id FROM \`nodes\` c JOIN arch t ON c.parentId = t.id
            )
            SELECT id FROM arch)`);
    }
    public async down(): Promise<void> {
        // Nothing to undo: the deleted tokens are gone for good (only their hashes were stored).
    }
}
