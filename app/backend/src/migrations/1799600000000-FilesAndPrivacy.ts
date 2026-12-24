import { MigrationInterface, QueryRunner } from "typeorm";
import { repairFileName } from "../common/file-name";

const PAGE = 1000;

/**
 * Comments can stay without an author (their project was handed over when the account was deleted). What accounts deleted
 * earlier left behind goes: their names in the activity log and the text history, entries about their own items, texts
 * of items that are gone. File names stored garbled (UTF-8 read as latin1) are repaired.
 */
export class FilesAndPrivacy1799600000000 implements MigrationInterface {
    name = 'FilesAndPrivacy1799600000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`comments\` MODIFY \`authorId\` int NULL`);

        await queryRunner.query(`DELETE FROM \`node_revisions\` WHERE NOT EXISTS (SELECT 1 FROM \`nodes\` n WHERE n.id = \`node_revisions\`.\`nodeId\`)`);
        await queryRunner.query(`UPDATE \`node_revisions\` SET \`actorName\` = NULL WHERE \`actorId\` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM \`users\` u WHERE u.id = \`node_revisions\`.\`actorId\`)`);
        await queryRunner.query(`DELETE FROM \`activities\` WHERE \`ownerId\` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM \`users\` u WHERE u.id = \`activities\`.\`ownerId\`) AND (\`projectId\` IS NULL OR NOT EXISTS (SELECT 1 FROM \`nodes\` n WHERE n.id = \`activities\`.\`projectId\`))`);
        await queryRunner.query(`UPDATE \`activities\` SET \`actorName\` = NULL, \`apiTokenName\` = NULL, \`apiTokenId\` = NULL, \`undoData\` = NULL WHERE \`actorId\` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM \`users\` u WHERE u.id = \`activities\`.\`actorId\`)`);
        await queryRunner.query(`UPDATE \`activities\` SET \`changes\` = JSON_SET(\`changes\`, '$.target.name', NULL) WHERE \`action\` = 'project.share_changed' AND JSON_VALUE(\`changes\`, '$.target.type') = 'user' AND NOT EXISTS (SELECT 1 FROM \`users\` u WHERE u.id = JSON_VALUE(\`activities\`.\`changes\`, '$.target.id'))`);

        await this.repair(queryRunner, 'attachments', 'filename', '1 = 1', repairFileName);
        // Projects named after an imported file: only names with control characters, which nobody types.
        await this.repair(queryRunner, 'nodes', 'name', `type = 'project' AND name IS NOT NULL`, (name) => /[\u0080-\u009f]/.test(name) ? repairFileName(name) : null);
        await this.repair(queryRunner, 'activities', 'changes', `action = 'task.attachment_changed' AND changes IS NOT NULL`, (json) => {
            const { attachment, ...rest } = JSON.parse(json) as { attachment?: { from?: string | null; to?: string | null } };
            const fixed = (v?: string | null) => (v ? (repairFileName(v) ?? v) : (v ?? null));
            const next = JSON.stringify({ ...rest, attachment: { from: fixed(attachment?.from), to: fixed(attachment?.to) } });
            return attachment && (fixed(attachment.from) !== (attachment.from ?? null) || fixed(attachment.to) !== (attachment.to ?? null)) ? next : null;
        });
    }

    /** `fix` gives the new value, or null to leave the row alone. */
    private async repair(queryRunner: QueryRunner, table: string, column: string, where: string, fix: (value: string) => string | null): Promise<void> {
        for (let after = 0; ;) {
            const rows: { id: number; value: unknown }[] = await queryRunner.query(`SELECT id, \`${column}\` AS value FROM \`${table}\` WHERE id > ? AND ${where} ORDER BY id LIMIT ${PAGE}`, [after]);
            for (const r of rows) {
                const next = fix(typeof r.value === 'string' ? r.value : JSON.stringify(r.value));
                // The time of the last change stays: nobody changed anything.
                if (next !== null) await queryRunner.query(`UPDATE \`${table}\` SET \`${column}\` = ?, updatedAt = updatedAt WHERE id = ?`, [next, r.id]);
            }
            if (rows.length < PAGE) return;
            after = rows[rows.length - 1].id;
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // The removed names and entries do not come back, and a comment needs an author again.
        await queryRunner.query(`DELETE FROM \`comments\` WHERE \`authorId\` IS NULL`);
        await queryRunner.query(`ALTER TABLE \`comments\` MODIFY \`authorId\` int NOT NULL`);
    }
}
