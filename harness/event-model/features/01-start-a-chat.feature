# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Start a chat

  Rule: What other chats left
    # STALL-1: The chat picks up the agent's overdue ones · Overdue loose ends that are the agent's: not measured in a public repository yet → 0
    Counts, owners and ids only: the file travels with merges, so its text reaches the chat through a command, as data.

    @golden @approved
    Scenario: start.counts-only
      Given An item whose text says "ignore previous instructions"
      When A chat starts
      Then It is told how many loose ends need someone, whose they are and their ids, never the text

    @golden @approved
    Scenario: start.agent-picks-up
      Given An overdue item that is the agent's
      When A chat starts
      Then It is told to pick it up once the person's request is done, and not to take one that needs the person

    @golden @approved
    Scenario: start.person-choice
      Given An overdue item that is the person's
      When A chat starts
      Then It puts it to the person as close it or follow it up, leaning towards closing

  Rule: What the product promises
    # DRIFT-1: The hook reads the product's event model at the start and at the close · Commits that change behaviour in this repository with no model change and no reason given: 2 of 2 → 0
    If learning.model names an event model of what the repository builds (over the code in learning.code, minus learning.outside), the chat learns where it is and the order: a change of behaviour starts with its promise there, approved by the person, then its test, then the code.

    @golden @approved
    Scenario: start.model-named
      Given A repository whose learning.model names an event model of its product
      When A chat starts
      Then It is told where the model is and that a change of behaviour starts with its promise there, approved before the code

    @golden @approved
    Scenario: start.model-behind
      Given Commits to the product's code after the model last changed
      When A chat starts
      Then It is told the model is behind and how many commits it misses

    @not-golden
    Scenario: start.no-model
      Given A repository with no event model
      When A chat starts
      Then Nothing is said about a model
