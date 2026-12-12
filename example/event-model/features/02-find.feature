# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Find

  Rule: Where am I
    How many notes and open tasks there are, and the latest notes.

    @golden @adopted
    Scenario: overview.counts
      Given Two notes, one open task and one done
      When The AI asks for the overview
      Then It says 2 notes and 1 open task

  Rule: Find a note
    Lexical search: a word in the title counts more than one in the text.

    @golden @adopted
    Scenario: search.title-first
      Given One note with the word in its title and one with it only in the text
      When They search for the word
      Then The note with it in the title comes first

    @not-golden @layer-6
    Scenario: search.recall
      Given The questions in the retrieval set
      When Each is searched
      Then Every expected note comes back
