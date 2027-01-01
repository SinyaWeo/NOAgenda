import type { AuthRequest } from '../../common/auth-user';
import { Controller, Get, Query, Request } from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { SearchService } from './search.service';

@LimitedTokens('nodes')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  async search(@Query('q') q: unknown, @Request() req: AuthRequest) {
    if (typeof q !== 'string' || q.trim().length < 2) {
      return { tasks: [], projects: [], documents: [], moreTasks: false, moreProjects: false, moreDocuments: false };
    }
    return this.searchService.search(req.user.userId, q.trim().slice(0, 100));
  }
}
