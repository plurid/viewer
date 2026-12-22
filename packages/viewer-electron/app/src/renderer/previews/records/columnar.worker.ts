import { readColumnar } from '@/domain/previews/records/columnar';
import { receiveBinary } from '@/renderer/previews/binary/receive';
receiveBinary(readColumnar);
