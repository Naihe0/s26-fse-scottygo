import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { packTransitData } from '../../common/compact-transit';
import type { ISuccess } from '../../common/server.responses';
import type {
  IBulkTransitData,
  ICompactTransitData
} from '../../common/transit.interface';

const compress = promisify(gzip);

/** One public JSON representation, shared by all readers of a static snapshot. */
class BulkResponse {
  readonly identity: Buffer;
  readonly etag: string;
  private compressed?: Promise<Buffer>;

  constructor(data: IBulkTransitData | ICompactTransitData) {
    const envelope: ISuccess = {
      name: 'BulkDataRetrieved',
      payload: data,
      message: `All transit data: ${data.routes.length} routes`
    };
    this.identity = Buffer.from(JSON.stringify(envelope));
    // Weak validators can be shared by byte-different content encodings.
    const digest = createHash('sha256')
      .update(this.identity)
      .digest('base64url');
    this.etag = `W/"${digest}"`;
  }

  gzip(): Promise<Buffer> {
    if (!this.compressed) {
      this.compressed = compress(this.identity).catch((err) => {
        this.compressed = undefined;
        throw err;
      });
    }
    return this.compressed;
  }
}

export type BulkFormat = 'full' | 'compact';

// Old bytes can be reclaimed once their snapshot and in-flight sends are gone.
const responses: Record<BulkFormat, WeakMap<IBulkTransitData, BulkResponse>> = {
  full: new WeakMap(),
  compact: new WeakMap()
};

export function bulkResponse(
  data: IBulkTransitData,
  format: BulkFormat = 'full'
): BulkResponse {
  let response = responses[format].get(data);
  if (!response) {
    response = new BulkResponse(
      format === 'compact' ? packTransitData(data) : data
    );
    responses[format].set(data, response);
  }
  return response;
}
