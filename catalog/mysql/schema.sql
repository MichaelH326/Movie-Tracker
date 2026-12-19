CREATE TABLE {P}titles (
  id VARCHAR(40) NOT NULL PRIMARY KEY, type VARCHAR(8) NOT NULL, title TEXT NOT NULL, original_title TEXT,
  year SMALLINT, date VARCHAR(10), runtime SMALLINT, overview TEXT, description TEXT, genres TEXT NOT NULL, subgenres TEXT,
  director TEXT, cast_json MEDIUMTEXT, crew_json TEXT, poster TEXT, poster_credit TEXT, backdrop TEXT, seasons SMALLINT, episodes INT,
  season_json MEDIUMTEXT, episode_json MEDIUMTEXT, status VARCHAR(40), subtype VARCHAR(40), language VARCHAR(80),
  network TEXT, rating TINYINT UNSIGNED, awards SMALLINT NOT NULL DEFAULT 0, popularity FLOAT NOT NULL DEFAULT 0,
  imdb_id VARCHAR(16), tmdb_id VARCHAR(16), wikidata_id VARCHAR(16), tvmaze_id INT, enwiki TEXT, extra MEDIUMTEXT,
  search_title TEXT, search_text TEXT,
  KEY type_pop (type, popularity), KEY type_date (type, date), KEY type_rating (type, rating), KEY type_year (type, year),
  KEY imdb (imdb_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--;;
CREATE TABLE {P}title_genres (
  title_id VARCHAR(40) NOT NULL, genre VARCHAR(80) NOT NULL, PRIMARY KEY (title_id, genre), KEY genre (genre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--;;
CREATE TABLE {P}people (
  id VARCHAR(160) NOT NULL PRIMARY KEY, name TEXT NOT NULL, department VARCHAR(40), score FLOAT NOT NULL DEFAULT 0,
  credits INT NOT NULL DEFAULT 0, photo TEXT, photo_credit TEXT, qid VARCHAR(16), description TEXT, bio TEXT,
  born VARCHAR(12), died VARCHAR(12), birthplace TEXT, occupations TEXT, enwiki TEXT, search_name TEXT,
  KEY score (score), KEY dept_score (department, score)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--;;
CREATE TABLE {P}credits (
  person_id VARCHAR(160) NOT NULL, title_id VARCHAR(40) NOT NULL, role VARCHAR(60) NOT NULL, chr TEXT,
  ord SMALLINT NOT NULL DEFAULT 0, PRIMARY KEY (person_id, title_id, role), KEY title (title_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--;;
CREATE TABLE {P}sources (
  title_id VARCHAR(40) NOT NULL, source VARCHAR(20) NOT NULL, url TEXT, PRIMARY KEY (title_id, source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--;;
CREATE TABLE {P}meta (k VARCHAR(40) NOT NULL PRIMARY KEY, v MEDIUMTEXT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
