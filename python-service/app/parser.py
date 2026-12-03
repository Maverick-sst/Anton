import fitz
import tiktoken

enc = tiktoken.get_encoding("cl100k_base")
CHUNK_SIZE = 500
MIN_CHUNK_SIZE = 60
OVERLAP = 80
BLOCK_SEPARATOR = "\n\n"

HEADINGS = {
    "ABOUT",
    "ADDITIONAL PROJECT DETAILS",
    "CERTIFICATIONS",
    "CONTACT",
    "CORE SKILLS",
    "EARLIER EXPERIENCE",
    "EDUCATION",
    "EXPERIENCE",
    "LANGUAGES",
    "MENTORING AND LEADERSHIP",
    "OPEN SOURCE",
    "PROFILE",
    "PROFESSIONAL SUMMARY",
    "PROJECTS",
    "SKILLS",
    "SUMMARY",
    "WORK EXPERIENCE",
}


def count_tokens(text: str) -> int:
    return len(enc.encode(text))


def token_offsets(text: str):
    tokens = enc.encode(text)
    offsets = [0]
    for token in tokens:
        offsets.append(offsets[-1] + len(enc.decode([token])))
    return tokens, offsets


def is_heading(line: str) -> bool:
    normalized = " ".join(line.strip().split())
    if not normalized or len(normalized) > 80:
        return False
    if normalized.upper() in HEADINGS:
        return True
    return normalized.isupper() and len(normalized.split()) <= 8


def block_heading(text: str):
    first_line = text.strip().splitlines()[0].strip()
    return first_line if is_heading(first_line) else None


def collect_blocks(page):
    raw_blocks = page.get_text("blocks")
    ordered = []

    for block in raw_blocks:
        if len(block) < 5:
            continue
        x0, y0, x1, y1, text = block[:5]
        if not text or not text.strip():
            continue
        ordered.append((round(y0, 1), round(x0, 1), text.strip()))

    ordered.sort(key=lambda item: (item[0], item[1]))

    page_text = ""
    blocks = []
    for _, _, text in ordered:
        if page_text:
            page_text += BLOCK_SEPARATOR
        start = len(page_text)
        page_text += text
        end = len(page_text)
        blocks.append({"text": text, "start": start, "end": end})

    return page_text, blocks


def build_chunk(page_text: str, page_number: int, chunk_index: int, blocks, section: str):
    start = blocks[0]["start"]
    end = blocks[-1]["end"]
    raw = page_text[start:end]
    leading = len(raw) - len(raw.lstrip())
    content = raw.strip()
    start += leading
    end = start + len(content)

    return {
        "content": content,
        "pageNumber": page_number,
        "section": section,
        "chunkIndex": chunk_index,
        "tokenCount": count_tokens(content),
        "startChar": start,
        "endChar": end,
    }


def split_large_block(block, page_number: int, start_index: int, section: str):
    tokens, offsets = token_offsets(block["text"])
    chunks = []
    start_token = 0
    chunk_index = start_index

    while start_token < len(tokens):
        end_token = min(start_token + CHUNK_SIZE, len(tokens))
        remaining = len(tokens) - end_token
        if 0 < remaining < MIN_CHUNK_SIZE:
            end_token = len(tokens)

        raw = enc.decode(tokens[start_token:end_token])
        leading = len(raw) - len(raw.lstrip())
        content = raw.strip()
        start_char = block["start"] + offsets[start_token] + leading
        end_char = start_char + len(content)

        chunks.append(
            {
                "content": content,
                "pageNumber": page_number,
                "section": section,
                "chunkIndex": chunk_index,
                "tokenCount": count_tokens(content),
                "startChar": start_char,
                "endChar": end_char,
            }
        )

        chunk_index += 1
        if end_token == len(tokens):
            break
        start_token += CHUNK_SIZE - OVERLAP

    return chunks


def chunk_page(page_text: str, blocks, page_number: int):
    chunks = []
    current = []
    current_tokens = 0
    current_section = ""
    section_at_start = ""
    last_section = ""

    def emit():
        nonlocal current, current_tokens, section_at_start
        if not current:
            return
        chunks.append(
            build_chunk(page_text, page_number, len(chunks), current, section_at_start)
        )
        current = []
        current_tokens = 0

    for block in blocks:
        heading = block_heading(block["text"])
        if heading:
            current_section = heading

        block_tokens = count_tokens(block["text"])
        if block_tokens > CHUNK_SIZE:
            emit()
            chunks.extend(
                split_large_block(block, page_number, len(chunks), current_section)
            )
            last_section = current_section
            continue

        if current and current_tokens + block_tokens > CHUNK_SIZE:
            previous = current[-1]
            previous_tokens = count_tokens(previous["text"])
            previous_section = last_section
            emit()

            if (
                previous_tokens <= OVERLAP
                and previous_tokens + block_tokens <= CHUNK_SIZE
            ):
                current = [previous]
                current_tokens = previous_tokens
                section_at_start = previous_section
            last_section = current_section

        if not current:
            section_at_start = current_section

        current.append(block)
        current_tokens += block_tokens
        last_section = current_section

    emit()

    if len(chunks) >= 2 and chunks[-1]["tokenCount"] < MIN_CHUNK_SIZE:
        previous = chunks[-2]
        if previous["pageNumber"] == page_number:
            start = previous["startChar"]
            end = chunks[-1]["endChar"]
            raw = page_text[start:end]
            leading = len(raw) - len(raw.lstrip())
            content = raw.strip()
            start += leading
            end = start + len(content)
            previous.update(
                {
                    "content": content,
                    "tokenCount": count_tokens(content),
                    "startChar": start,
                    "endChar": end,
                }
            )
            chunks.pop()

    for index, chunk in enumerate(chunks):
        chunk["chunkIndex"] = index

    return chunks


def parse_pdf(buffer: bytes):
    doc = fitz.open(stream=buffer, filetype="pdf")
    all_chunks = []
    page_count = len(doc)

    try:
        for page in doc:
            page_text, blocks = collect_blocks(page)
            if not page_text:
                continue
            all_chunks.extend(chunk_page(page_text, blocks, page.number + 1))
    finally:
        doc.close()

    return {"chunks": all_chunks, "pageCount": page_count}
